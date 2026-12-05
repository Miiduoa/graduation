/**
 * 通知投遞 worker 的執行行程。
 *
 * **在這支檔案存在之前，整條投遞路是死的**：`NotificationDeliveryWorker` 有重試、
 * dead-letter、勿擾時段、逐主題偏好與送達回呼，`WebPushDeliveryProvider` 有完整的加密與
 * VAPID 簽章，但**沒有任何一個行程會去呼叫它們**——排程進了 `notification_delivery_jobs`
 * 就停在那裡。畫面上「你會收到推播通知」因此是一句沒有人在執行的承諾。
 *
 * 這支檔案就是那個行程。
 */

import { config as loadEnvironment } from "dotenv";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readProcessObservabilityConfig, startObservability } from "./observability";
import type { CampusDatabase } from "./database";
import type { PeriodicWorkerHealthServer } from "./periodic-worker-health";

const here = dirname(fileURLToPath(import.meta.url));
loadEnvironment({ path: resolve(here, "../../../.env"), quiet: true });

const isProduction = process.env.NODE_ENV === "production";
const observability = startObservability(
  readProcessObservabilityConfig(process.env, isProduction, "campus-notification-delivery"),
);
const shutdownController = new AbortController();
let stopping = false;
const stop = () => {
  stopping = true;
  shutdownController.abort();
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);

let database: CampusDatabase | undefined;
let healthServer: PeriodicWorkerHealthServer | undefined;
try {
  const [
    { createDatabase },
    { PeriodicWorkerHealthTracker, startPeriodicWorkerHealthServer },
    { readNotificationDeliveryWorkerConfig },
    { NotificationDeliveryWorker },
    { WebPushDeliveryProvider },
    { readEmailRuntime, reconcileEmailChannelAvailability },
    { readSmsRuntime, reconcileSmsChannelAvailability },
    { buildNotificationDeliveryProviderMap },
  ] = await Promise.all([
    import("./database"),
    import("./periodic-worker-health"),
    import("./notification-delivery-worker-config"),
    import("./notifications/notification-delivery-worker"),
    import("./notifications/web-push-provider"),
    import("./notifications/email-config"),
    import("./notifications/sms-config"),
    import("./notifications/notification-delivery-provider-map"),
  ]);
  const workerConfig = readNotificationDeliveryWorkerConfig(process.env, isProduction);
  database = await createDatabase({
    runtimeConfig: workerConfig.database,
    schemaMode: isProduction ? "verify" : "apply",
    attendanceCodeSecret: workerConfig.attendanceCodeSecret,
  });
  /**
   * `push`、`email` 與 `sms` 都只在對應的顯式 channel flag 啟用且 provider
   * 設定完整時註冊。Worker 啟用卻映射不出任何 provider 會直接停止。
   *
   * **三個管道現在都有供應商實作了。** 這段註解先前寫著「`sms` 仍然沒有供應商
   * ……它缺的是要簽約的第三方，不是還沒寫的程式」——`email` 也曾經在同一句裡。
   * 兩者現在都走自己的協定客戶端（SMTP／SMPP），缺的只剩下各自的連線設定。
   */
  const emailRuntime = readEmailRuntime(process.env, database);
  await reconcileEmailChannelAvailability(database, emailRuntime);
  const smsRuntime = readSmsRuntime(process.env, database);
  await reconcileSmsChannelAvailability(database, smsRuntime);
  const pushProvider = workerConfig.webPush
    ? new WebPushDeliveryProvider(database, workerConfig.webPush)
    : undefined;
  const providers = buildNotificationDeliveryProviderMap(
    workerConfig,
    {
      ...(pushProvider ? { push: pushProvider } : {}),
      ...(emailRuntime.state === "configured" ? { email: emailRuntime.provider } : {}),
      ...(smsRuntime.state === "configured" ? { sms: smsRuntime.provider } : {}),
    },
  );
  const worker = new NotificationDeliveryWorker(
    database,
    providers,
    { batchSize: workerConfig.batchSize },
  );
  const tracker = new PeriodicWorkerHealthTracker(workerConfig.readinessMaxStaleMs);
  healthServer = await startPeriodicWorkerHealthServer({
    database,
    tracker,
    host: workerConfig.healthHost,
    port: workerConfig.healthPort,
  });
  let consecutiveFailures = 0;
  while (!stopping) {
    try {
      const result = await worker.deliverBatch(shutdownController.signal);
      tracker.markSuccess();
      consecutiveFailures = 0;
      if (result.claimed > 0) {
        console.log(JSON.stringify({
          level: "info",
          event: "notification_delivery.batch",
          ...result,
        }));
      }
      /**
       * 進 dead-letter 的通知**要吵**。它代表某個人該收到的東西永遠不會到，
       * 而承辦人有一個 requeue 的動作可以做——沒有這一行，那個動作沒有人知道該去按。
       */
      /**
       * **租約在中途被接走也要吵，而且不可以混進 `dead_letter`。**
       *
       * 它不是失敗：那一則可能已經被推播服務收下了，只是這個行程已經沒有資格
       * 替它寫下結論——接手的 worker 會從工作的真實狀態重新開始。
       * 偶爾一兩筆是正常的（一批工作裡排在後面的那件遲到了）；
       * 持續出現代表 `NOTIFICATION_DELIVERY_BATCH_SIZE` 相對於一批的實際耗時太大，
       * 而那是一個要調設定的訊號，不是一個要 requeue 的待辦。
       *
       * **`unknown` 分開報，因為它指向另一個地方。** `lost` 是「別人接走了」，
       * `unknown` 是「續約那一刻資料庫答不出來」——後者要去看連線池與資料庫健康，
       * 而不是去調批次大小。壓成一個數字就得挑一邊講。
       */
      if (result.leaseLost > 0 || result.leaseUnknown > 0) {
        console.warn(JSON.stringify({
          level: "warn",
          event: "notification_delivery.lease_not_held",
          lost: result.leaseLost,
          unknown: result.leaseUnknown,
          batchSize: workerConfig.batchSize,
        }));
      }
      if (result.deadLettered > 0) {
        console.error(JSON.stringify({
          level: "error",
          event: "notification_delivery.dead_letter",
          count: result.deadLettered,
        }));
      }
      if (!stopping && result.claimed === 0) await delay(workerConfig.pollMs, shutdownController.signal);
    } catch (error) {
      if (stopping) break;
      tracker.markFailure();
      consecutiveFailures += 1;
      const retryMs = Math.min(30_000, 500 * (2 ** Math.min(consecutiveFailures - 1, 6)));
      console.error(JSON.stringify({
        level: "error",
        event: "notification_delivery.worker_error",
        errorCode: safeErrorCode(error),
        retryMs,
      }));
      await delay(retryMs, shutdownController.signal);
    }
  }
} finally {
  try {
    await healthServer?.close();
  } finally {
    try {
      await database?.close();
    } finally {
      await observability.shutdown();
    }
  }
}

function delay(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * 只留錯誤碼，不留訊息。投遞失敗的訊息裡可能夾著 push endpoint，
 * 而那是一個「送得到某個人」的位址，不該進日誌。
 */
function safeErrorCode(error: unknown): string {
  if (error && typeof error === "object" && "code" in error && typeof error.code === "string") {
    return error.code;
  }
  return "UNKNOWN";
}
