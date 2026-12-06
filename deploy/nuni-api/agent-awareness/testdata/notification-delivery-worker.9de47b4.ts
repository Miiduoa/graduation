import { createHash, randomUUID } from "node:crypto";
import { isUnverifiedLegacyDeletionNotification, UNVERIFIED_LEGACY_DELETION_NOTIFICATION } from "@campus/contracts";
import type { CampusDatabase, SqlExecutor } from "../database";

export type NotificationExternalChannel = "push" | "email" | "sms";

export interface NotificationDeliveryMessage {
  tenantId: string;
  notificationId: string;
  recipientPersonId: string;
  channel: NotificationExternalChannel;
  title: string;
  body: string;
  topic: string;
  templateKey: string;
  templateVersion: number;
}

/**
 * 供應商收下之後，還會不會有下一則消息。
 *
 * `"none"`：**這一次沒有要求送達回報，所以收下之後不會再有下文**。
 * RFC 8030 §5 逐字：「A 201 (Created) response indicates that the push message
 * was accepted. ... This does not indicate that the message was delivered to the
 * user agent.」我們知道的只有 push service 收下了。
 *
 * 這是**這個實作目前的選擇**，不是瀏覽器推播的極限——§5.1 的 receipt 就是
 * 為這件事存在的。用字上要守住這個差別：說「沒辦法知道」會把一個
 * 「我們沒有去要」講成一個「這件事做不到」。
 *
 * `"awaiting-receipt"`：**這個供應商真的有回呼**，工作要留在 `awaiting-callback`
 * 等 `NotificationDeliveryReconciler.recordCallback`。RFC 8030 §5.1 描述的正是這條路：
 * 請求要帶 `Prefer: respond-async`，push service 回 **202 (Accepted)** 並附上
 * `urn:ietf:params:push:receipt` 的 receipt subscription。
 *
 * **預設是 `"none"`。** 一個沒有明講的供應商，就是沒有回呼——
 * 反過來預設會讓每一則通知停在「等待確認」，而那個確認永遠不會來。
 */
export type NotificationDeliveryConfirmation = "none" | "awaiting-receipt";

/**
 * 「供應商收下了，而且不會再有送達回報」這件事的穩定機器碼。
 * 使用者看到的那句話由 `describeNotificationDeliveryAttempt` 產生，
 * 這裡只負責讓那句話有一個查得到、對得起來的依據。
 */
export const PROVIDER_ACCEPTED_NO_RECEIPT = "PUSH_ACCEPTED_NO_RECEIPT";

export interface NotificationDeliveryReceipt {
  providerReference: string;
  /** 省略等同 `"none"`。要走回呼的供應商必須自己說出來。 */
  confirmation?: NotificationDeliveryConfirmation;
}

export interface NotificationDeliveryProvider {
  send(
    message: NotificationDeliveryMessage,
    signal?: AbortSignal,
  ): Promise<NotificationDeliveryReceipt>;
}

/**
 * 供應商可以宣告「這則送不到這個收件人，而且重試不會改變」。
 *
 * **這與失敗是兩件事，分開的理由是 dead-letter 那條路是給人看的。**
 * 收件人沒有任何一台訂閱過的瀏覽器，重試八次仍然沒有——它會變成一筆
 * 承辦人打開來也不知道要做什麼的待辦，而真正該被看見的失敗會被淹沒在裡面。
 *
 * 這種情況的正確結果是 `suppressed`：使用者在自己的送達狀態上讀得到原因，
 * 而承辦人的佇列裡不會多一件不存在的工作。
 */
/**
 * 供應商附在錯誤上的「這麼久之後再來」。沒有就回 undefined，走我方的退避公式。
 */
export function providerRetryAfterSeconds(error: unknown): number | undefined {
  if (!error || typeof error !== "object" || !("retryAfterSeconds" in error)) return undefined;
  const value = (error as { retryAfterSeconds?: unknown }).retryAfterSeconds;
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

export function isUndeliverableToRecipient(error: unknown): boolean {
  return Boolean(
    error
    && typeof error === "object"
    && "deliverableToRecipient" in error
    && (error as { deliverableToRecipient?: unknown }).deliverableToRecipient === false,
  );
}

/** Permanent provider failures cannot become successful by retrying unchanged input. */
export function isPermanentDeliveryFailure(error: unknown): boolean {
  return Boolean(
    error
    && typeof error === "object"
    && "permanent" in error
    && (error as { permanent?: unknown }).permanent === true,
  );
}

interface DeliveryJob {
  tenant_id: string;
  notification_id: string;
  channel: NotificationExternalChannel;
  next_attempt_number: number;
}

interface TopicOverride {
  topic?: string;
  channels?: { push?: boolean; email?: boolean; sms?: boolean };
}

interface DeliverySource {
  person_id: string;
  title: string;
  body: string;
  topic: string;
  template_key: string;
  template_version: number;
  action_ref: string | null;
  credential_status: string;
  time_zone: string;
  default_push: boolean;
  default_email: boolean;
  default_sms: boolean;
  topic_overrides: TopicOverride[] | string;
  quiet_hours_enabled: boolean;
  quiet_hours_starts_at_local: string | null;
  quiet_hours_ends_at_local: string | null;
}

/**
 * 這一刻我們對「租約還是不是自己的」知道多少。
 *
 * **三態而不是兩態，是這一段最重要的一個決定。** 續約查詢丟例外時
 * （連線斷了、逾時），我們**不知道**那個 UPDATE 有沒有生效，也不知道
 * 這段時間裡有沒有別人把工作接走。把它當成 `"held"` 會讓外部副作用
 * 在沒有憑據的情況下繼續發生，然後拿一把可能已經失效的鑰匙寫結論——
 * 那正是可以造出重複投遞的那一條路。所以不確定就**關門**：
 * 中止送出、什麼結論都不寫、把這一件記成 unknown 讓下一輪重來。
 */
export type NotificationLeaseState = "held" | "lost" | "unknown";

export interface NotificationDeliveryBatchResult {
  claimed: number;
  accepted: number;
  failed: number;
  deadLettered: number;
  deferred: number;
  suppressed: number;
  /**
   * **租約在做事的中途被別人接走的次數。**
   *
   * 它不是失敗：這一則可能已經被推播服務收下了，只是**這個** worker 已經沒有資格
   * 替它寫下結論。混進 `failed` 會讓退避計數與 dead-letter 長出一筆不存在的失敗；
   * 靜靜吞掉則會讓「為什麼這批只做了三件」變成無跡可循。所以它自己一欄。
   */
  leaseLost: number;
  /**
   * **問不到租約狀態的次數。** 與 `leaseLost` 分開，因為它們指向不同的原因：
   * 前者是「別人接走了」（把 batchSize 調小），後者是「資料庫那一刻答不出來」
   * （去看連線池與資料庫健康）。壓成一個數字就得挑一邊講，而承辦這件事的人
   * 會照著錯的方向查。兩者的處置相同：不寫任何結論。
   */
  leaseUnknown: number;
  /**
   * 行程正在關閉，工作被**原封不動交還**（`scheduled`、`next_run_at=now()`）的次數。
   * 它不是失敗：沒有用掉退避次數、沒有寫 attempt、也不會因此進 dead-letter。
   */
  released: number;
}

export class NotificationDeliveryWorker {
  private readonly batchSize: number;
  private readonly leaseSeconds: number;
  private readonly maxAttempts: number;
  private readonly baseBackoffSeconds: number;
  private readonly maxBackoffSeconds: number;
  private readonly leaseRenewalLimit: number;

  constructor(
    private readonly database: CampusDatabase,
    private readonly providers: Partial<Record<NotificationExternalChannel, NotificationDeliveryProvider>>,
    options: {
      batchSize?: number;
      leaseSeconds?: number;
      maxAttempts?: number;
      baseBackoffSeconds?: number;
      maxBackoffSeconds?: number;
      leaseRenewalLimit?: number;
    } = {},
  ) {
    this.batchSize = options.batchSize ?? 20;
    this.leaseSeconds = options.leaseSeconds ?? 60;
    this.maxAttempts = options.maxAttempts ?? 8;
    this.baseBackoffSeconds = options.baseBackoffSeconds ?? 30;
    this.maxBackoffSeconds = options.maxBackoffSeconds ?? 3_600;
    /**
     * 預設 20 次、每次推遠 `leaseSeconds`——以預設的 60 秒算，一件工作最多
     * 抱著租約 20 分鐘。那已經遠超過任何一次合理的推播送出（每個訂閱 10 秒逾時），
     * 而它同時保證一個壞掉的供應商不會把一件工作永久扣住。
     */
    this.leaseRenewalLimit = options.leaseRenewalLimit ?? 20;
  }

  async deliverBatch(signal?: AbortSignal): Promise<NotificationDeliveryBatchResult> {
    const result: NotificationDeliveryBatchResult = {
      claimed: 0, accepted: 0, failed: 0, deadLettered: 0, deferred: 0, suppressed: 0,
      leaseLost: 0, leaseUnknown: 0, released: 0,
    };
    if (signal?.aborted) return result;
    const channels = (Object.entries(this.providers) as Array<
      [NotificationExternalChannel, NotificationDeliveryProvider | undefined]
    >).filter((entry): entry is [NotificationExternalChannel, NotificationDeliveryProvider] => Boolean(entry[1]))
      .map(([channel]) => channel);
    if (channels.length === 0) return result;

    const leaseOwner = randomUUID();
    const jobs = await this.claim(channels, leaseOwner);
    result.claimed = jobs.length;
    for (const job of jobs) {
      if (signal?.aborted) {
        if (await this.release(job, leaseOwner, "WORKER_STOPPED")) result.released += 1;
        else result.leaseLost += 1;
        continue;
      }
      /**
       * **一件事丟掉租約，不可以連累它的兄弟。**
       *
       * 先前 `fail()` 裡的 `requireLease` 會丟 `DELIVERY_LEASE_LOST`，
       * 而那個例外從 `deliverBatch` 一路穿出去——這一批剩下的每一件都沒有被處理，
       * 而且它們的租約還掛在這個 worker 身上，要等到過期才會有人接手。
       * 一件遲到的工作因此讓整批停擺。現在每一件各自結算，最壞的情況是這一件不算數。
       */
      await this.deliverOne(job, leaseOwner, result, signal);
    }
    return result;
  }

  /**
   * 一件工作的完整生命週期，**任何一步都不會把例外丟回批次迴圈**。
   *
   * 順序是刻意的：先換一份新鮮的租約，再讀資料、判斷偏好與勿擾，
   * 最後才是可能很久的供應商送出。心跳只包住最後那一段——
   * 前面幾步是幾個毫秒的查詢，替它們開一個計時器只會增加交錯的機會。
   */
  private async deliverOne(
    job: DeliveryJob,
    leaseOwner: string,
    result: NotificationDeliveryBatchResult,
    signal?: AbortSignal,
  ): Promise<void> {
    /**
     * **在做任何有副作用的事之前，先確認租約還是自己的，並且把它推遠。**
     *
     * `claim()` 一次租下最多 20 件，然後一件一件做。排在後面的那一件，
     * 從被租下到真的輪到它，可能已經過了好幾分鐘——而 WebPush 對每一個訂閱
     * 最久要花 10 秒。租約早就過期、被另一個 worker 接走了，這一件卻還會
     * 照樣送出推播、再拿一把失效的鑰匙去寫結論。
     *
     * **這一行不在任何 try 裡面，所以 `renewLease` 絕對不能丟。**
     * 它丟出來的話，這一批剩下的每一件都不會被處理，而且租約還掛在
     * 這個 worker 身上要等到過期——那正是這一段要修掉的形狀。
     * `renewLease` 因此自己吞掉例外並回 `"unknown"`。
     */
    const fresh = await this.renewLease(job, leaseOwner);
    if (fresh !== "held") {
      this.countLease(result, fresh);
      return;
    }

    let source: DeliverySource;
    let quietResumeAt: string | null;
    try {
      source = await this.source(job);
      if (source.credential_status !== "active") {
        throw Object.assign(new Error("recipient is not active"), { code: "RECIPIENT_INACTIVE" });
      }
      // An exact legacy signature is grounds to deny an unsafe claim, never
      // evidence of deletion or a guessed association with a deletion request.
      if (isUnverifiedLegacyDeletionNotification({ topic: source.topic, templateKey: source.template_key,
        templateVersion: source.template_version, actionRef: source.action_ref, title: source.title, body: source.body })) {
        this.countSettled(result, "suppressed", await this.settle(() => this.suppress(job, leaseOwner,
          UNVERIFIED_LEGACY_DELETION_NOTIFICATION.reasonCode)));
        return;
      }
      const channelDecision = decideChannel(source, job.channel);
      if (!channelDecision.enabled) {
        this.countSettled(
          result,
          "suppressed",
          await this.settle(() => this.suppress(job, leaseOwner, channelDecision.reasonCode)),
        );
        return;
      }
      quietResumeAt = await this.quietHoursResumeAt(source);
    } catch (error) {
      await this.settleFailure(job, leaseOwner, error, result);
      return;
    }
    if (quietResumeAt) {
      this.countSettled(
        result,
        "deferred",
        await this.settle(() => this.defer(job, leaseOwner, quietResumeAt)),
      );
      return;
    }

    const provider = this.providers[job.channel]!;
    const heartbeat = this.startLeaseHeartbeat(job, leaseOwner, signal);
    let receipt: NotificationDeliveryReceipt | undefined;
    let sendError: unknown;
    try {
      receipt = await provider.send({
        tenantId: job.tenant_id,
        notificationId: job.notification_id,
        recipientPersonId: source.person_id,
        channel: job.channel,
        title: source.title,
        body: source.body,
        topic: source.topic,
        templateKey: source.template_key,
        templateVersion: source.template_version,
      }, heartbeat.signal);
    } catch (error) {
      sendError = error;
    } finally {
      /**
       * **心跳一定要在寫結論之前停下來。** 結算走的是一個對 job 列
       * `FOR UPDATE` 的交易，而心跳走的是另一條連線：交錯的話心跳會卡在鎖上，
       * 等交易提交後才醒來，看到的是一列已經不是 `leased` 的工作，
       * 於是把一件**剛剛成功結算完**的事回報成租約遺失。
       */
      await heartbeat.stop();
    }

    /**
     * **租約沒了、或問不到，就到此為止：不寫結論、不記失敗、不動兄弟。**
     *
     * 推播可能已經真的送出去了——網路上的送出是 at-least-once，這裡沒有辦法
     * 把它收回來。能保證的是**這個** worker 不會在失去資格（或失去憑據）之後
     * 再寫一次結論，而接手的 worker 會從 `notification_delivery_jobs` 的真實狀態
     * 重新開始。宣稱「剛好一次」需要的是與外部服務共用的交易，那個東西不存在。
     */
    if (heartbeat.lease !== "held") {
      this.countLease(result, heartbeat.lease);
      return;
    }

    if (sendError !== undefined) {
      /**
       * **行程正在關閉不是供應商的錯。**
       *
       * shutdown signal 一中止，供應商就會丟出一個中止錯誤。先前它走的是
       * `fail()`：用掉一次退避重試、把失敗計數往 dead-letter 推進一格，
       * 而理由碼寫的是一句指向 push service 的話。一次滾動更新就會替每一件
       * 正在送的工作各記一筆假的失敗，而承辦人的佇列會因此長出待辦。
       *
       * 租約還在自己手上，所以可以**原封不動交還**：狀態回 `scheduled`、
       * 立刻可再領、不寫 attempt、不動 `failure_count` 與 `next_attempt_number`。
       * 交還本身若因為租約已經不是我們的而落空（0 列），那就什麼都不做——
       * 那時工作本來就在別人手上。
       */
      if (signal?.aborted) {
        if (await this.release(job, leaseOwner, "WORKER_STOPPED")) result.released += 1;
        else result.leaseLost += 1;
        return;
      }
      await this.settleFailure(job, leaseOwner, sendError, result);
      return;
    }
    this.countSettled(
      result,
      "accepted",
      await this.settle(() => this.accept(job, leaseOwner, receipt!)),
    );
  }

  private countLease(result: NotificationDeliveryBatchResult, lease: NotificationLeaseState): void {
    if (lease === "lost") result.leaseLost += 1;
    else if (lease === "unknown") result.leaseUnknown += 1;
  }

  /**
   * 結算成功就記在它自己的欄位，結算落空一律是**租約遺失**。
   *
   * 這裡不會出現 `unknown`：`settle()` 只把 `DELIVERY_LEASE_LOST` 轉成 `false`，
   * 而那個碼只由 `requireLease` 在**明確查到租約不屬於自己**時丟出來。
   * 資料庫本身壞掉時 `settle()` 照樣往外丟，不會被誤記成一次遺失。
   */
  private countSettled(
    result: NotificationDeliveryBatchResult,
    field: "accepted" | "suppressed" | "deferred",
    settled: boolean,
  ): void {
    if (settled) result[field] += 1;
    else result.leaseLost += 1;
  }

  private async settleFailure(
    job: DeliveryJob,
    leaseOwner: string,
    error: unknown,
    result: NotificationDeliveryBatchResult,
  ): Promise<void> {
    /**
     * 送不到這個收件人（沒有裝置）與送失敗（服務端拒絕）分開處置。
     * 合併的話，前者會用掉八次重試、再變成一筆沒有人修得了的 dead-letter。
     */
    if (isUndeliverableToRecipient(error)) {
      this.countSettled(
        result,
        "suppressed",
        await this.settle(() => this.suppress(job, leaseOwner, safeErrorCode(error))),
      );
      return;
    }
    if (isPermanentDeliveryFailure(error)) {
      let deadLettered = false;
      const settled = await this.settle(async () => {
        deadLettered = await this.fail(
          job,
          leaseOwner,
          safeErrorCode(error),
          undefined,
          true,
        );
      });
      if (!settled) {
        result.leaseLost += 1;
        return;
      }
      result.failed += 1;
      if (deadLettered) result.deadLettered += 1;
      return;
    }
    let deadLettered: boolean | undefined;
    const settled = await this.settle(async () => {
      deadLettered = await this.fail(
        job,
        leaseOwner,
        safeErrorCode(error),
        providerRetryAfterSeconds(error),
      );
    });
    if (!settled) {
      result.leaseLost += 1;
      return;
    }
    result.failed += 1;
    if (deadLettered) result.deadLettered += 1;
  }

  /**
   * 結算一件工作。回 `false` 代表**租約已經不是我們的**，其他例外照樣往外丟。
   *
   * 只吞 `DELIVERY_LEASE_LOST` 這一個碼：資料庫連不上、CHECK 被違反這類問題
   * 仍然要炸出來被看到，把它們一起吞掉會讓一批壞資料安靜地消失。
   */
  private async settle(work: () => Promise<unknown>): Promise<boolean> {
    try {
      await work();
      return true;
    } catch (error) {
      if (error && typeof error === "object" && "code" in error
        && (error as { code?: unknown }).code === "DELIVERY_LEASE_LOST") {
        return false;
      }
      throw error;
    }
  }

  /**
   * 把租約往後推一格。**`lease_owner=$4` 就是這裡完整的正確性條件。**
   *
   * 看起來還缺一個 `lease_expires_at>now()`（「過期的租約不該續回來」），
   * 但那個條件會製造一個新的壞處而擋不下任何一種重複：
   *
   * - **擋不下重複**：`claim()` 重新認領時會把 `lease_owner` 換成自己的 UUID，
   *   所以真的被接走之後，`lease_owner=$4` 本來就對不上，這裡會回 0 列。
   * - **race 也擋得住**：`claim()` 走的是 `FOR UPDATE SKIP LOCKED`。這一行的
   *   UPDATE 會先拿到列鎖，於是同一瞬間的認領**跳過**這一列而不是等它；
   *   反過來若認領先拿到鎖，這一行會等到它提交，然後在 `lease_owner` 上落空。
   *   兩個方向都不會出現「兩個 worker 同時認為自己持有」。
   * - **加上它反而會傷人**：`claim()` 一次租下 20 件，排在後面的那一件很可能在
   *   輪到它之前就過了原本的租約，而**沒有任何人接走**。那時放棄它，等於
   *   一批工作只有前面幾件做得成，剩下的每一輪都要再等一次過期——
   *   而它們本來還好好地掛在我們自己名下。
   */
  private async renewLease(job: DeliveryJob, leaseOwner: string): Promise<NotificationLeaseState> {
    try {
      const renewed = await this.database.query<{ notification_id: string }>(
        `UPDATE notification_delivery_jobs
            SET lease_expires_at=now() + ($5::double precision * interval '1 second'),
                updated_at=now(),version=version+1
          WHERE tenant_id=$1 AND notification_id=$2 AND channel=$3
            AND state='leased' AND lease_owner=$4
          RETURNING notification_id`,
        [job.tenant_id, job.notification_id, job.channel, leaseOwner, this.leaseSeconds],
      );
      return renewed.rows.length > 0 ? "held" : "lost";
    } catch {
      /**
       * **這個 catch 從不往外丟，也從不回 `"held"`。**
       *
       * 往外丟的話，`deliverOne` 開頭那一次續約會在 try 之外炸開，
       * 整批剩下的工作全部沒有被處理——正是這一輪要修掉的那個形狀。
       * 回 `"held"` 的話，我們會在**沒有任何憑據**的情況下繼續送出推播，
       * 而那段時間裡工作可能早就過期並被另一個 worker 接走：兩邊各送一次。
       *
       * 唯一誠實的答案是 `"unknown"`，而 unknown 的處置是關門。
       */
      return "unknown";
    }
  }

  /**
   * 供應商送出期間的租約心跳。
   *
   * **有界**：最多續 `leaseRenewalLimit` 次。沒有上限的話，一個卡住的供應商
   * （例如一個收件人有幾十台裝置、每一台各花 10 秒逾時）可以無限期地把一件工作
   * 抱在手上，而承辦人的畫面會一直說「正在處理」。用完之後心跳會中止這次送出，
   * 讓它循正常的失敗路徑退避重試——那是看得見、也追得回來的下場。
   */
  private startLeaseHeartbeat(
    job: DeliveryJob,
    leaseOwner: string,
    signal?: AbortSignal,
  ): { signal: AbortSignal; lease: NotificationLeaseState; stop: () => Promise<void> } {
    const controller = new AbortController();
    const state: { lease: NotificationLeaseState; stopped: boolean } = {
      lease: "held",
      stopped: false,
    };
    const onExternalAbort = () => controller.abort();
    /**
     * `{ once: true }` 不夠：worker 行程的 shutdown signal 活到行程結束，
     * 而它在正常運作時永遠不會觸發，所以每一件工作都會在上面多留一個 listener。
     * 這與 `web-push-provider.ts` 的 W-4 是同一個形狀，所以同樣在收尾時移除。
     */
    signal?.addEventListener("abort", onExternalAbort);
    if (signal?.aborted) controller.abort();

    const intervalMs = Math.max(250, Math.floor((this.leaseSeconds * 1_000) / 3));
    let renewals = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let inFlight: Promise<void> = Promise.resolve();

    const beat = (): void => {
      inFlight = (async () => {
        if (state.stopped || state.lease !== "held") return;
        renewals += 1;
        if (renewals > this.leaseRenewalLimit) {
          /**
           * 續約次數用完：租約**還是我們的**，但這次送出已經久到不合理。
           * 中止它、讓它循正常的失敗路徑退避重試——那是看得見、也追得回來的下場，
           * 而一個卡住的供應商不會把一件工作永久扣住。
           */
          controller.abort(Object.assign(
            new Error("delivery lease renewal budget exhausted"),
            { code: "NOTIFICATION_DELIVERY_LEASE_RENEWAL_EXHAUSTED" },
          ));
          return;
        }
        const lease = await this.renewLease(job, leaseOwner);
        if (state.stopped) return;
        if (lease !== "held") {
          /**
           * **`lost` 與 `unknown` 在這裡走同一條路：立刻停手。**
           *
           * 先前 `unknown` 被當成 `held`，理由寫的是「下一拍就會知道答案」——
           * 而在那一拍之前，供應商還在對一台一台裝置送推播，
           * 而租約可能早就過期並被接走了。沒有憑據就不繼續產生外部副作用。
           */
          state.lease = lease;
          controller.abort(Object.assign(
            new Error(lease === "lost" ? "delivery lease lost" : "delivery lease state unknown"),
            { code: lease === "lost" ? "DELIVERY_LEASE_LOST" : "DELIVERY_LEASE_UNKNOWN" },
          ));
          return;
        }
        timer = setTimeout(beat, intervalMs);
        timer.unref?.();
      })();
    };
    timer = setTimeout(beat, intervalMs);
    timer.unref?.();

    return {
      signal: controller.signal,
      get lease() { return state.lease; },
      stop: async () => {
        state.stopped = true;
        if (timer) clearTimeout(timer);
        signal?.removeEventListener("abort", onExternalAbort);
        // 正在飛的那一拍要等它落地，否則它會在結算交易中途才更新租約。
        await inFlight.catch(() => undefined);
      },
    };
  }

  private async claim(channels: NotificationExternalChannel[], leaseOwner: string): Promise<DeliveryJob[]> {
    return this.database.transaction(async (tx) => {
      const due = await tx.query<DeliveryJob>(
        `SELECT tenant_id,notification_id,channel,next_attempt_number
           FROM notification_delivery_jobs
          WHERE channel=ANY($1::text[])
            AND (
              (state='scheduled' AND next_run_at<=now())
              OR
              (state='leased' AND lease_expires_at<=now())
            )
          ORDER BY next_run_at,tenant_id,notification_id,channel
          FOR UPDATE SKIP LOCKED
          LIMIT $2`,
        [channels, this.batchSize],
      );
      for (const job of due.rows) {
        await tx.query(
          `UPDATE notification_delivery_jobs
              SET state='leased',lease_owner=$4,
                  lease_expires_at=now() + ($5::double precision * interval '1 second'),
                  updated_at=now(),version=version+1
            WHERE tenant_id=$1 AND notification_id=$2 AND channel=$3`,
          [job.tenant_id, job.notification_id, job.channel, leaseOwner, this.leaseSeconds],
        );
      }
      return due.rows;
    });
  }

  private async source(job: DeliveryJob): Promise<DeliverySource> {
    const source = (await this.database.query<DeliverySource>(
      `SELECT notification.person_id,notification.title,notification.body,notification.topic,
              notification.template_key,notification.template_version,notification.action_ref,person.credential_status,
              preference.time_zone,preference.default_push,preference.default_email,preference.default_sms,
              preference.topic_overrides,preference.quiet_hours_enabled,
              preference.quiet_hours_starts_at_local,preference.quiet_hours_ends_at_local
         FROM notifications notification
         JOIN people person
           ON person.tenant_id=notification.tenant_id AND person.id=notification.person_id
         JOIN notification_preferences preference
           ON preference.tenant_id=notification.tenant_id AND preference.person_id=notification.person_id
        WHERE notification.tenant_id=$1 AND notification.id=$2`,
      [job.tenant_id, job.notification_id],
    )).rows[0];
    if (!source) throw Object.assign(new Error("notification source not found"), { code: "NOTIFICATION_NOT_FOUND" });
    return source;
  }

  private async quietHoursResumeAt(source: DeliverySource): Promise<string | null> {
    if (!source.quiet_hours_enabled || !source.quiet_hours_starts_at_local || !source.quiet_hours_ends_at_local) {
      return null;
    }
    const active = (await this.database.query<{ active: boolean }>(
      `SELECT notification_quiet_hours_active($1,$2,$3,$4,now()) AS active`,
      [
        source.time_zone,
        source.quiet_hours_starts_at_local,
        source.quiet_hours_ends_at_local,
        source.topic,
      ],
    )).rows[0]?.active;
    if (!active) return null;
    return (await this.database.query<{ resume_at: string }>(
      `SELECT notification_quiet_hours_resume_at($1,$2,$3,now())::text AS resume_at`,
      [source.time_zone, source.quiet_hours_starts_at_local, source.quiet_hours_ends_at_local],
    )).rows[0]?.resume_at ?? null;
  }

  /**
   * 供應商收下了。**收下之後的狀態由供應商自己宣告，不由這裡假設。**
   *
   * `confirmation` 省略或 `"none"`：這一次沒有要求送達回報，所以工作在這裡就結束——
   * 狀態 `accepted`、`completed_at` 落下、attempt 記 `accepted`。
   * （RFC 8030 §5：201 只代表 push service 收下了，
   * 「This does not indicate that the message was delivered to the user agent.」）
   *
   * 先前這裡一律寫 `awaiting-callback`，而推播沒有任何回呼端點：
   * 每一則收下的通知都會**永久**停在「已交給外部服務，等待確認」，
   * 沒有 `completed_at`、不是終局，只會單調累積。承辦人的畫面上那句話
   * 因此是一句沒有人會兌現的承諾。
   *
   * `confirmation === "awaiting-receipt"`：這個供應商真的有 receipt／回呼
   * （RFC 8030 §5.1 的 `Prefer: respond-async` ＋ 202 那條路），
   * 工作留在 `awaiting-callback` 等 `NotificationDeliveryReconciler`。
   * 那條路一行都沒有被拿掉——被拿掉的只有「推播預設走它」這個假設。
   *
   * **`delivered` 不會從這裡產生。** 只有真正的回呼（供應商說裝置拿到了）
   * 才寫得出那個字。
   */
  private async accept(
    job: DeliveryJob,
    leaseOwner: string,
    receipt: NotificationDeliveryReceipt,
  ): Promise<void> {
    const providerReference = receipt.providerReference;
    if (!providerReference || providerReference.length > 500) {
      throw Object.assign(new Error("provider reference invalid"), { code: "PROVIDER_REFERENCE_INVALID" });
    }
    const awaitingReceipt = receipt.confirmation === "awaiting-receipt";
    await this.database.transaction(async (tx) => {
      await this.requireLease(tx, job, leaseOwner);
      await this.appendAttempt(
        tx,
        job,
        awaitingReceipt ? "sending" : "accepted",
        awaitingReceipt ? null : PROVIDER_ACCEPTED_NO_RECEIPT,
        providerReference,
        null,
      );
      await tx.query(
        `UPDATE notification_delivery_jobs
            SET state=$6,next_attempt_number=next_attempt_number+1,
                lease_owner=NULL,lease_expires_at=NULL,provider_reference=$5,accepted_at=now(),
                completed_at=CASE WHEN $6='accepted' THEN now() ELSE NULL END,
                last_reason_code=$7,updated_at=now(),version=version+1
          WHERE tenant_id=$1 AND notification_id=$2 AND channel=$3 AND lease_owner=$4`,
        [
          job.tenant_id,
          job.notification_id,
          job.channel,
          leaseOwner,
          providerReference,
          awaitingReceipt ? "awaiting-callback" : "accepted",
          awaitingReceipt ? null : PROVIDER_ACCEPTED_NO_RECEIPT,
        ],
      );
    });
  }

  private async defer(job: DeliveryJob, leaseOwner: string, resumeAt: string): Promise<void> {
    await this.database.transaction(async (tx) => {
      await this.requireLease(tx, job, leaseOwner);
      const latest = (await tx.query<{ state: string; reason_code: string | null }>(
        `SELECT state,reason_code
           FROM notification_delivery_attempts
          WHERE tenant_id=$1 AND notification_id=$2 AND channel=$3
          ORDER BY attempt_number DESC
          LIMIT 1`,
        [job.tenant_id, job.notification_id, job.channel],
      )).rows[0];
      const alreadyDeferred = latest?.state === "queued" && latest.reason_code === "QUIET_HOURS";
      if (!alreadyDeferred) {
        await this.appendAttempt(tx, job, "queued", "QUIET_HOURS", null, resumeAt);
      }
      await tx.query(
        `UPDATE notification_delivery_jobs
            SET state='scheduled',
                next_attempt_number=next_attempt_number + CASE WHEN $6 THEN 0 ELSE 1 END,
                next_run_at=$5::timestamptz,lease_owner=NULL,lease_expires_at=NULL,
                last_reason_code='QUIET_HOURS',updated_at=now(),version=version+1
          WHERE tenant_id=$1 AND notification_id=$2 AND channel=$3 AND lease_owner=$4`,
        [job.tenant_id, job.notification_id, job.channel, leaseOwner, resumeAt, alreadyDeferred],
      );
    });
  }

  private async suppress(job: DeliveryJob, leaseOwner: string, reasonCode: string): Promise<void> {
    await this.database.transaction(async (tx) => {
      await this.requireLease(tx, job, leaseOwner);
      await this.appendAttempt(tx, job, "suppressed", reasonCode, null, null);
      await tx.query(
        `UPDATE notification_delivery_jobs
            SET state='suppressed',next_attempt_number=next_attempt_number+1,
                completed_at=now(),lease_owner=NULL,lease_expires_at=NULL,
                last_reason_code=$5,updated_at=now(),version=version+1
          WHERE tenant_id=$1 AND notification_id=$2 AND channel=$3 AND lease_owner=$4`,
        [job.tenant_id, job.notification_id, job.channel, leaseOwner, reasonCode],
      );
    });
  }

  /**
   * `providerRetryAfterSeconds`：供應商自己說「這麼久之後再來」（HTTP `Retry-After`）。
   *
   * **有值時它勝過我方的退避公式，但只在它更長的時候。** push service 限流時
   * 給的秒數是它自己的節流窗口，比它早回去只會再被拒一次；比它晚回去則沒有壞處。
   * 取兩者較大的一個，並且仍然受 `maxBackoffSeconds` 上限保護——
   * 一個回報 `Retry-After: 86400` 的服務端不該讓一則校園通知睡一整天。
   *
   * 先前 provider 讀了這個值卻沒有任何欄位帶得出來，`web-push-provider.ts` 的註解
   * 說「照著回報給呼叫端當退避依據」而那件事沒有發生。由零寫入監看席位指出（W-3）。
   */
  private async fail(
    job: DeliveryJob,
    leaseOwner: string,
    reasonCode: string,
    providerRetryAfterSeconds?: number,
    permanent = false,
  ): Promise<boolean> {
    return this.database.transaction(async (tx) => {
      const current = await this.requireLease(tx, job, leaseOwner);
      const nextFailureCount = current.failure_count + 1;
      const deadLettered = permanent || nextFailureCount >= this.maxAttempts;
      const backoffSeconds = Math.min(
        this.maxBackoffSeconds,
        Math.max(
          this.baseBackoffSeconds * (2 ** Math.min(nextFailureCount - 1, 16)),
          providerRetryAfterSeconds && Number.isFinite(providerRetryAfterSeconds)
            ? providerRetryAfterSeconds
            : 0,
        ),
      );
      const nextRetryAt = deadLettered
        ? null
        : (await tx.query<{ next_retry_at: string }>(
          `SELECT (now() + ($1::double precision * interval '1 second'))::text AS next_retry_at`,
          [backoffSeconds],
        )).rows[0]?.next_retry_at ?? null;
      await this.appendAttempt(tx, job, "failed", reasonCode, null, nextRetryAt);
      await tx.query(
        `UPDATE notification_delivery_jobs
            SET state=$5,next_attempt_number=next_attempt_number+1,
                failure_count=$6,next_run_at=now() + ($7::double precision * interval '1 second'),
                lease_owner=NULL,lease_expires_at=NULL,last_reason_code=$8,
                updated_at=now(),version=version+1
          WHERE tenant_id=$1 AND notification_id=$2 AND channel=$3 AND lease_owner=$4`,
        [
          job.tenant_id,
          job.notification_id,
          job.channel,
          leaseOwner,
          deadLettered ? "dead-letter" : "scheduled",
          nextFailureCount,
          backoffSeconds,
          reasonCode,
        ],
      );
      return deadLettered;
    });
  }

  /**
   * 把工作原封不動交還。回 `false` 代表**這一列已經不是我們的了**，
   * 那時什麼都沒被寫下去——`lease_owner=$4` 這個條件就是那道門。
   *
   * 交還不寫 attempt、不動 `failure_count` 與 `next_attempt_number`：
   * 行程關閉不是一次投遞嘗試，把它記成嘗試會用掉使用者的重試次數。
   */
  private async release(job: DeliveryJob, leaseOwner: string, reasonCode: string): Promise<boolean> {
    const released = await this.database.query<{ notification_id: string }>(
      `UPDATE notification_delivery_jobs
          SET state='scheduled',lease_owner=NULL,lease_expires_at=NULL,next_run_at=now(),
              last_reason_code=$5,updated_at=now(),version=version+1
        WHERE tenant_id=$1 AND notification_id=$2 AND channel=$3 AND lease_owner=$4
        RETURNING notification_id`,
      [job.tenant_id, job.notification_id, job.channel, leaseOwner, reasonCode],
    );
    return released.rows.length > 0;
  }

  private async requireLease(
    tx: SqlExecutor,
    job: DeliveryJob,
    leaseOwner: string,
  ): Promise<{ failure_count: number }> {
    const current = (await tx.query<{ failure_count: number }>(
      `SELECT failure_count
         FROM notification_delivery_jobs
        WHERE tenant_id=$1 AND notification_id=$2 AND channel=$3
          AND state='leased' AND lease_owner=$4 AND lease_expires_at>now()
        FOR UPDATE`,
      [job.tenant_id, job.notification_id, job.channel, leaseOwner],
    )).rows[0];
    if (!current) throw Object.assign(new Error("delivery lease lost"), { code: "DELIVERY_LEASE_LOST" });
    return current;
  }

  private async appendAttempt(
    tx: SqlExecutor,
    job: DeliveryJob,
    state: "queued" | "sending" | "accepted" | "failed" | "suppressed",
    reasonCode: string | null,
    providerReference: string | null,
    nextRetryAt: string | null,
  ): Promise<void> {
    await tx.query(
      `INSERT INTO notification_delivery_attempts
        (tenant_id,id,notification_id,channel,state,attempt_number,provider_reference,reason_code,next_retry_at,delivered_at)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9::timestamptz,CASE WHEN $5='delivered' THEN now() ELSE NULL END)`,
      [
        job.tenant_id,
        `${job.notification_id}:${job.channel}:${job.next_attempt_number}:${randomUUID()}`,
        job.notification_id,
        job.channel,
        state,
        job.next_attempt_number,
        providerReference,
        reasonCode,
        nextRetryAt,
      ],
    );
  }
}

export interface NotificationDeliveryCallback {
  tenantId: string;
  channel: NotificationExternalChannel;
  callbackId: string;
  providerReference: string;
  outcome: "delivered" | "transient-failure" | "permanent-failure";
  reasonCode: string;
}

export class NotificationDeliveryReconciler {
  constructor(private readonly database: CampusDatabase) {}

  async recordCallback(
    callback: NotificationDeliveryCallback,
  ): Promise<{ state: "completed" | "scheduled" | "dead-letter"; replayed: boolean }> {
    this.validateCallback(callback);
    const requestSha256 = createHash("sha256").update(JSON.stringify(callback)).digest("hex");
    return this.database.transaction(async (tx) => {
      const prior = (await tx.query<{ request_sha256: string; outcome: NotificationDeliveryCallback["outcome"] }>(
        `SELECT request_sha256,outcome
           FROM notification_delivery_callbacks
          WHERE tenant_id=$1 AND channel=$2 AND callback_id=$3
          FOR UPDATE`,
        [callback.tenantId, callback.channel, callback.callbackId],
      )).rows[0];
      if (prior) {
        if (prior.request_sha256 !== requestSha256) {
          throw codedError("NOTIFICATION_CALLBACK_IDEMPOTENCY_CONFLICT");
        }
        return { state: callbackState(prior.outcome), replayed: true };
      }

      const job = (await tx.query<{ notification_id: string; next_attempt_number: number }>(
        `SELECT notification_id,next_attempt_number
           FROM notification_delivery_jobs
          WHERE tenant_id=$1 AND channel=$2 AND provider_reference=$3 AND state='awaiting-callback'
          FOR UPDATE`,
        [callback.tenantId, callback.channel, callback.providerReference],
      )).rows[0];
      if (!job) throw codedError("NOTIFICATION_CALLBACK_JOB_NOT_FOUND");

      const delivered = callback.outcome === "delivered";
      await tx.query(
        `INSERT INTO notification_delivery_attempts
          (tenant_id,id,notification_id,channel,state,attempt_number,provider_reference,reason_code,delivered_at)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,CASE WHEN $5='delivered' THEN now() ELSE NULL END)`,
        [
          callback.tenantId,
          `${job.notification_id}:${callback.channel}:${job.next_attempt_number}:${randomUUID()}`,
          job.notification_id,
          callback.channel,
          delivered ? "delivered" : "failed",
          job.next_attempt_number,
          callback.providerReference,
          callback.reasonCode,
        ],
      );
      const state = callbackState(callback.outcome);
      await tx.query(
        `UPDATE notification_delivery_jobs
            SET state=$4,next_attempt_number=next_attempt_number+1,
                failure_count=failure_count + CASE WHEN $5 THEN 0 ELSE 1 END,
                next_run_at=CASE WHEN $4='scheduled' THEN now() ELSE next_run_at END,
                completed_at=CASE WHEN $4='completed' THEN now() ELSE NULL END,
                last_reason_code=$6,updated_at=now(),version=version+1
          WHERE tenant_id=$1 AND notification_id=$2 AND channel=$3`,
        [
          callback.tenantId,
          job.notification_id,
          callback.channel,
          state,
          delivered,
          callback.reasonCode,
        ],
      );
      await tx.query(
        `INSERT INTO notification_delivery_callbacks
          (tenant_id,channel,callback_id,provider_reference,request_sha256,outcome,reason_code,notification_id)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
        [
          callback.tenantId,
          callback.channel,
          callback.callbackId,
          callback.providerReference,
          requestSha256,
          callback.outcome,
          callback.reasonCode,
          job.notification_id,
        ],
      );
      return { state, replayed: false };
    });
  }

  private validateCallback(callback: NotificationDeliveryCallback): void {
    if (!/^[A-Za-z0-9_.:-]{1,200}$/.test(callback.tenantId)
      || !/^[A-Za-z0-9_.:-]{1,300}$/.test(callback.callbackId)
      || callback.providerReference.length < 1
      || callback.providerReference.length > 500
      || !/^[A-Z0-9_]{1,100}$/.test(callback.reasonCode)) {
      throw codedError("NOTIFICATION_CALLBACK_INVALID");
    }
  }
}

function decideChannel(
  source: DeliverySource,
  channel: NotificationExternalChannel,
): { enabled: true } | { enabled: false; reasonCode: "TOPIC_CHANNEL_DISABLED" | "USER_CHANNEL_DISABLED" } {
  const overrides = typeof source.topic_overrides === "string"
    ? JSON.parse(source.topic_overrides) as TopicOverride[]
    : source.topic_overrides;
  const match = Array.isArray(overrides)
    ? overrides.find((item) => item?.topic === source.topic)
    : undefined;
  const override = match?.channels?.[channel];
  if (override === false) return { enabled: false, reasonCode: "TOPIC_CHANNEL_DISABLED" };
  if (override === true) return { enabled: true };
  const fallback = channel === "push"
    ? source.default_push
    : channel === "email" ? source.default_email : source.default_sms;
  if (!fallback) return { enabled: false, reasonCode: "USER_CHANNEL_DISABLED" };
  return { enabled: true };
}

function callbackState(
  outcome: NotificationDeliveryCallback["outcome"],
): "completed" | "scheduled" | "dead-letter" {
  if (outcome === "delivered") return "completed";
  return outcome === "transient-failure" ? "scheduled" : "dead-letter";
}

function codedError(code: string): Error & { code: string } {
  return Object.assign(new Error(code), { code });
}

function safeErrorCode(error: unknown): string {
  const candidate = error && typeof error === "object" && "code" in error
    ? String(error.code)
    : error instanceof Error ? error.name : "NOTIFICATION_PROVIDER_FAILED";
  return /^[A-Z0-9_]{1,100}$/.test(candidate) ? candidate : "NOTIFICATION_PROVIDER_FAILED";
}
