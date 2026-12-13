import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Image, Platform, ScrollView, View } from 'react-native';
import { AppTopBar, useAppTopBarPresent } from '../components/AppTopBar';
import { useAuth } from '../state/auth';
import { useSchool } from '../state/school';
import { useTabBarContentBottomPadding } from '../ui/navigationTheme';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import {
  ActionButton,
  PageTitle,
  StatePanel,
  StatusPill,
  SummaryCard,
  type SummaryRowProps,
} from '../ui/kit';
import {
  pickPrintDocument,
  previewAndPrintDocument,
  sharePrintDocument,
  savePrintDocument,
  documentSizeLabel,
  isDocumentActionCancelled,
  DocumentOperationError,
  type PrintDocument,
} from '../features/printing/documents';

type Selection = { scope: string; document: PrintDocument };
type Action = 'pick' | 'print' | 'share';

/**
 * Screen states (Figma NX023–NX030, NX204–NX210). Handing a file to the system print
 * dialog, share sheet or browser download is never reported as printed / sent / saved.
 */
type PrintView =
  | { kind: 'main' }
  | { kind: 'prepare' }
  | { kind: 'print-opened' }
  | { kind: 'share-opened' }
  | { kind: 'download-handoff' }
  | { kind: 'confirm-remove' }
  | { kind: 'error'; action: Action; tooLarge: boolean; message: string; fileName?: string }
  | { kind: 'cancelled' }
  | { kind: 'scope-changed' };

const ACCEPTED_HINT = '支援 PDF、PNG、JPEG 與 Word 文件，每個檔案上限 25 MB';

type Props = { navigation?: { goBack?: () => void } };

export function PrintServiceScreen({ navigation }: Props = {}) {
  useThemeVersion();
  const { user } = useAuth();
  const { school } = useSchool();
  const topBarPresent = useAppTopBarPresent();
  const bottomPadding = useTabBarContentBottomPadding();
  const scope = JSON.stringify([user?.uid, school.id]);
  const currentScope = useRef(scope);
  currentScope.current = scope;
  const generation = useRef(0);
  const mounted = useRef(true);
  const actionLock = useRef<symbol | null>(null);
  const hadDocument = useRef(false);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [operation, setOperation] = useState<{ scope: string; action: Action } | null>(null);
  const [screen, setScreen] = useState<{ scope: string; view: PrintView }>({
    scope,
    view: { kind: 'main' },
  });
  const document = selection?.scope === scope ? selection.document : null;
  const busy = operation?.scope === scope ? operation.action : null;
  const view: PrintView = screen.scope === scope ? screen.view : { kind: 'main' };
  const isWeb = Platform.OS === 'web';
  const goBack = () => navigation?.goBack?.();

  const show = useCallback((next: PrintView) => setScreen({ scope, view: next }), [scope]);

  useEffect(() => {
    hadDocument.current = Boolean(selection);
  }, [selection]);

  useEffect(() => {
    mounted.current = true;
    actionLock.current = null;
    const changed = hadDocument.current;
    setSelection(null);
    setOperation(null);
    // A file picked by the previous account or school is dropped, and the user is told why.
    setScreen({ scope, view: changed ? { kind: 'scope-changed' } : { kind: 'main' } });
    generation.current += 1;
    return () => {
      mounted.current = false;
      generation.current += 1;
    };
  }, [scope]);

  const run = useCallback(
    async (action: Action) => {
      if (actionLock.current || !mounted.current || currentScope.current !== scope) return;
      const token = Symbol(action);
      const request = generation.current;
      actionLock.current = token;
      setOperation({ scope, action });
      const isCurrent = () =>
        mounted.current && currentScope.current === scope && generation.current === request;
      try {
        if (action === 'pick') {
          const next = await pickPrintDocument();
          if (!isCurrent()) return;
          if (next) {
            setSelection({ scope, document: next });
            show({ kind: 'main' });
          } else if (!document) {
            show({ kind: 'cancelled' });
          } else {
            // Cancelling a replacement keeps the current document.
            show({ kind: 'main' });
          }
        } else if (document) {
          if (action === 'print') {
            await previewAndPrintDocument(document, isCurrent);
            if (isCurrent()) show({ kind: 'print-opened' });
          } else {
            await sharePrintDocument(document, isCurrent);
            if (isCurrent()) show({ kind: 'share-opened' });
          }
        }
      } catch (error) {
        if (!isCurrent()) return;
        if (isDocumentActionCancelled(error)) {
          show({ kind: 'main' });
          return;
        }
        const known = error instanceof DocumentOperationError ? error : null;
        show({
          kind: 'error',
          action,
          tooLarge: known?.reason === 'too-large',
          message: known ? known.message : '請確認檔案仍可讀取，稍後再試。',
          // A rejected pick is about the new file, never the document still selected.
          fileName: known?.fileName ?? (action === 'pick' ? undefined : document?.name),
        });
      } finally {
        if (actionLock.current === token) actionLock.current = null;
        if (isCurrent()) setOperation(null);
      }
    },
    [document, scope, show],
  );

  const remove = () => {
    if (busy) return;
    generation.current += 1;
    setSelection(null);
    show({ kind: 'main' });
  };

  const save = () => {
    if (!document) return;
    savePrintDocument(document);
    show({ kind: 'download-handoff' });
  };

  const fileRows: SummaryRowProps[] = document ? [{ label: '文件', value: document.name }] : [];
  const backToDocument = { label: '回到文件', onPress: () => show({ kind: 'main' }) };

  let body: React.ReactNode;
  switch (view.kind) {
    case 'cancelled':
      body = (
        <StatePanel
          testID="print-cancelled"
          kind="empty"
          title="文件選擇已取消"
          primaryAction={{ label: '重新選擇文件', onPress: () => void run('pick') }}
          secondaryAction={{ label: '返回校園', onPress: goBack }}
        />
      );
      break;
    case 'scope-changed':
      body = (
        <StatePanel
          testID="print-scope-changed"
          kind="unavailable"
          title="文件範圍已改變"
          message="登入帳號或學校已變更，請重新選取目前帳號要處理的文件。"
          primaryAction={{ label: '重新選擇文件', onPress: () => void run('pick') }}
        />
      );
      break;
    case 'error':
      body = (
        <StatePanel
          testID="print-error"
          kind="error"
          title={view.tooLarge ? '文件超過大小限制' : '文件無法處理'}
          message={view.tooLarge ? '檔案超過 25 MB' : view.message}
          rows={view.fileName ? [{ label: '文件', value: view.fileName }] : undefined}
          primaryAction={
            view.action === 'pick' || view.tooLarge || !document
              ? { label: '重新選取文件', onPress: () => void run('pick') }
              : { label: '重試', onPress: () => void run(view.action) }
          }
          secondaryAction={document ? { label: '返回文件', onPress: () => show({ kind: 'main' }) } : undefined}
        />
      );
      break;
    case 'print-opened':
      body = document ? (
        <StatePanel
          testID="print-opened"
          kind="pending"
          title={isWeb ? '文件預覽已開啟' : '列印視窗已開啟'}
          rows={[...fileRows, isWeb
                ? { label: '列印狀態', value: <StatusPill status="unknown" label="請在瀏覽器確認" /> }
                : { label: '列印進度', value: <StatusPill status="unknown" label="請在印表機確認" /> }]}
          primaryAction={backToDocument}
        />
      ) : null;
      break;
    case 'share-opened':
      body = document ? (
        <StatePanel
          testID="print-share-opened"
          kind="pending"
          title="系統分享選單"
          rows={[...fileRows, { label: '傳送結果', value: <StatusPill status="unknown" /> }]}
          primaryAction={backToDocument}
        />
      ) : null;
      break;
    case 'download-handoff':
      body = document ? (
        <StatePanel
          testID="print-download-handoff"
          kind="pending"
          title="檔案已交由瀏覽器下載"
          message="請在瀏覽器的下載項目確認檔案。"
          rows={fileRows}
          primaryAction={backToDocument}
        />
      ) : null;
      break;
    case 'confirm-remove':
      body = document ? (
        <>
          <PageTitle title="移除目前文件？" />
          <SummaryCard rows={fileRows} />
          <View style={{ gap: 12 }}>
            <ActionButton variant="danger" label="移除文件" onPress={remove} testID="print-remove-confirm" />
            <ActionButton variant="ghost" label="保留文件" onPress={() => show({ kind: 'main' })} />
          </View>
        </>
      ) : null;
      break;
    case 'prepare':
      body = document ? (
        <>
          <PageTitle title={isWeb ? '準備開啟文件預覽' : '準備開啟列印'} />
          <SummaryCard
            rows={[...fileRows, { label: '列印位置', value: isWeb ? '瀏覽器新分頁' : '系統列印視窗' }]}
          />
          <View style={{ gap: 12 }}>
            <ActionButton
              label={isWeb ? '開啟文件預覽' : '開啟系統列印'}
              loading={busy === 'print'}
              disabled={Boolean(busy)}
              accessibilityHint="份數、紙張、彩色與雙面選項由系統及印表機提供"
              onPress={() => void run('print')}
              testID="print-open-system"
            />
            <ActionButton
              variant="ghost"
              label="取消"
              disabled={Boolean(busy)}
              onPress={() => show({ kind: 'main' })}
            />
          </View>
        </>
      ) : null;
      break;
    case 'main':
      break;
  }

  if (body == null) {
    if (!document) {
      body = (
        <>
          <PageTitle title="文件與列印" />
          <SummaryCard rows={[{ label: '文件', value: '尚未選擇' }]} />
          <ActionButton
            label="選擇文件"
            loading={busy === 'pick'}
            disabled={Boolean(busy)}
            accessibilityHint={ACCEPTED_HINT}
            onPress={() => void run('pick')}
            testID="print-pick"
          />
        </>
      );
    } else {
      const office = document.kind === 'office';
      body = (
        <>
          <PageTitle title={office ? '用其他 App 開啟 Word 文件' : '文件預覽'} />
          {document.kind === 'image' ? (
            <Image
              source={{ uri: document.uri }}
              accessibilityLabel={`文件預覽：${document.name}`}
              resizeMode="contain"
              style={{
                width: '100%',
                height: 240,
                backgroundColor: theme.colors.surface2,
                borderRadius: 20,
              }}
            />
          ) : null}
          <SummaryCard
            rows={[
              { label: '檔案', value: document.name },
              { label: '大小', value: documentSizeLabel(document.size) },
            ]}
          />
          <View style={{ gap: 12 }}>
            {office ? (
              <ActionButton
                label="開啟系統分享"
                loading={busy === 'share'}
                disabled={Boolean(busy)}
                accessibilityHint="Word 文件請用其他 App 開啟；若要在這裡列印，請先轉成 PDF"
                onPress={() => void run('share')}
              />
            ) : (
              <>
                <ActionButton
                  label={isWeb ? '開啟文件預覽' : '預覽並列印'}
                  disabled={Boolean(busy)}
                  onPress={() => show({ kind: 'prepare' })}
                  testID="print-preview"
                />
                <ActionButton
                  variant="secondary"
                  label="用其他 App 開啟或分享"
                  loading={busy === 'share'}
                  disabled={Boolean(busy)}
                  onPress={() => void run('share')}
                />
              </>
            )}
            {isWeb ? (
              <ActionButton variant="ghost" label="儲存檔案" disabled={Boolean(busy)} onPress={save} />
            ) : null}
            <ActionButton
              variant="ghost"
              label="更換文件"
              loading={busy === 'pick'}
              disabled={Boolean(busy)}
              accessibilityHint={ACCEPTED_HINT}
              onPress={() => void run('pick')}
            />
            <ActionButton
              variant="danger"
              label="移除文件"
              disabled={Boolean(busy)}
              onPress={() => show({ kind: 'confirm-remove' })}
            />
          </View>
        </>
      );
    }
  }

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.bg }}>
      {topBarPresent ? null : <AppTopBar leading="back" onBack={goBack} />}
      <ScrollView
        contentContainerStyle={{
          gap: 20,
          paddingHorizontal: theme.layout.screenHorizontalPadding,
          paddingTop: 20,
          paddingBottom: bottomPadding + 20,
        }}
      >
        {body}
      </ScrollView>
    </View>
  );
}
