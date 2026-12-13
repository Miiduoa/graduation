import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

export function files(root: string): string[] {
  return fs
    .readdirSync(root, { withFileTypes: true })
    .flatMap((entry) => {
      const name = path.join(root, entry.name);
      return entry.isDirectory() ? files(name) : [name];
    })
    .sort();
}

export type InternalLink = { file: string; line: number; target: string };

export type UnknownLink = { file: string; line: number; expression: string; reason: string };

export function extractLinkCandidates(source: string, file: string) {
  const links: InternalLink[] = [];
  const unknown: UnknownLink[] = [];
  // 觸發條件都必須以文字出現在原始碼：JSX 屬性 name=、設定欄位 name:、
  // 導航呼叫 name(、location.href =，或檔案本身是 link/navigation/destination
  // 的 return 掃描對象；都沒有時不可能產生候選，先跳過解析。
  // 1489 個檔案逐檔解析是 CI 逾時主因之一。
  if (
    !/\b(?:href|to|action|returnUrl)\s*=|(?:\b\w*Href|\bhref|\bpath|\broute|\bto)\s*:|['"](?:\w*Href|href|path|route|to)['"]\s*:|\b(?:router|window\.location|location)\s*\.\s*(?:push|replace|assign)\s*(?:\?\.)?\s*\(|\b(?:redirect|permanentRedirect|appendSchoolContext|withSchoolContext|academicLabel|lmsLabel|campusServiceHref|loginHref|route|href|replaceServiceListQuery|useServiceListQuery)\s*(?:\?\.)?\s*\(|\bwindow\s*\.\s*open\s*(?:\?\.)?\s*\(|\blocation\s*\.\s*href\s*=/.test(
      source,
    ) &&
    !/(?:link|navigation|destination)/i.test(file)
  )
    return { links, unknown };
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const navigationCall =
    /^(?:(?:router|window\.location|location)\.(?:push|replace|assign)|redirect|permanentRedirect|window\.open|appendSchoolContext|withSchoolContext|academicLabel|lmsLabel|campusServiceHref|loginHref|route|href|replaceServiceListQuery|useServiceListQuery)$/;
  // 以詞彙作用域查找同檔宣告，避免不同作用域的同名變數互相覆蓋。
  // 原本每檔建立 ts.Program + type checker 只為了取得符號身分，1489 檔在
  // CI coverage 與平行 worker 競爭下超過 60 秒；改用 parent chain 加作用域
  // 宣告表，宣告種類與寫入判定維持原語意，不再逐檔建 program。
  const scopes = new Map<ts.Node, Map<string, ts.Node>>();
  function declare(scope: ts.Node, name: string, declaration: ts.Node) {
    let table = scopes.get(scope);
    if (!table) scopes.set(scope, (table = new Map()));
    table.set(name, declaration);
  }
  function declareBinding(scope: ts.Node, name: ts.BindingName, declaration: ts.Node) {
    if (ts.isIdentifier(name)) declare(scope, name.text, declaration);
    else
      for (const element of name.elements)
        if (ts.isBindingElement(element)) declareBinding(scope, element.name, element);
  }
  const isScope = (node: ts.Node): boolean =>
    ts.isSourceFile(node) ||
    ts.isBlock(node) ||
    ts.isModuleBlock(node) ||
    ts.isCaseBlock(node) ||
    ts.isCatchClause(node) ||
    ts.isForStatement(node) ||
    ts.isForInStatement(node) ||
    ts.isForOfStatement(node) ||
    ts.isFunctionLike(node) ||
    ts.isClassStaticBlockDeclaration(node);
  function nearestScope(node: ts.Node, varScope = false): ts.Node {
    let current: ts.Node | undefined = node.parent;
    while (current) {
      if (
        varScope
          ? ts.isSourceFile(current) ||
            ts.isModuleBlock(current) ||
            ts.isFunctionLike(current) ||
            ts.isClassStaticBlockDeclaration(current)
          : isScope(current)
      )
        return current;
      current = current.parent;
    }
    return tree;
  }
  const writeTargets: ts.Node[] = [];
  const candidates: ts.Expression[] = [];
  function dottedName(node: ts.Expression): string | undefined {
    if (ts.isIdentifier(node)) return node.text;
    if (ts.isPropertyAccessExpression(node) && !node.questionDotToken) {
      const left = dottedName(node.expression);
      return left === undefined ? undefined : left + '.' + node.name.text;
    }
    return undefined;
  }
  function collect(node: ts.Node) {
    if (ts.isVariableDeclarationList(node)) {
      const isVar = (node.flags & ts.NodeFlags.BlockScoped) === 0;
      for (const declaration of node.declarations)
        declareBinding(nearestScope(node, isVar), declaration.name, declaration);
    } else if (ts.isParameter(node)) {
      declareBinding(node.parent, node.name, node);
    } else if ((ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) && node.name) {
      declare(nearestScope(node), node.name.text, node);
    } else if (ts.isEnumDeclaration(node) || ts.isImportEqualsDeclaration(node)) {
      declare(nearestScope(node), node.name.text, node);
    } else if (ts.isNamespaceImport(node) || ts.isImportSpecifier(node)) {
      declare(tree, node.name.text, node);
    } else if (ts.isImportClause(node) && node.name) {
      declare(tree, node.name.text, node);
    } else if ((ts.isFunctionExpression(node) || ts.isClassExpression(node)) && node.name) {
      declare(node, node.name.text, node);
    } else if (ts.isCatchClause(node) && node.variableDeclaration) {
      declareBinding(node, node.variableDeclaration.name, node.variableDeclaration);
    }
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
      node.operatorToken.kind <= ts.SyntaxKind.LastAssignment
    )
      writeTargets.push(node.left);
    if (
      (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) &&
      (node.operator === ts.SyntaxKind.PlusPlusToken ||
        node.operator === ts.SyntaxKind.MinusMinusToken)
    )
      writeTargets.push(node.operand);
    if (
      (ts.isForInStatement(node) || ts.isForOfStatement(node)) &&
      !ts.isVariableDeclarationList(node.initializer)
    )
      writeTargets.push(node.initializer);
    if (
      ts.isJsxAttribute(node) &&
      ts.isIdentifier(node.name) &&
      /^(href|to|action|returnUrl)$/.test(node.name.text)
    ) {
      if (node.initializer && ts.isStringLiteral(node.initializer))
        candidates.push(node.initializer);
      else if (
        node.initializer &&
        ts.isJsxExpression(node.initializer) &&
        node.initializer.expression
      )
        candidates.push(node.initializer.expression);
    }
    if (
      ts.isPropertyAssignment(node) &&
      /^(.*Href|href|path|route|to)$/.test(
        (ts.isComputedPropertyName(node.name) ? node.name.getText(tree) : node.name.text).replace(
          /['"]/g,
          '',
        ),
      )
    )
      candidates.push(node.initializer);
    if (ts.isCallExpression(node) && node.arguments[0]) {
      const callee = dottedName(node.expression);
      if (callee && navigationCall.test(callee)) candidates.push(node.arguments[0]);
    }
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      /^(?:window\.)?location\.href$/.test(dottedName(node.left) ?? '')
    )
      candidates.push(node.right);
    if (
      ts.isReturnStatement(node) &&
      node.expression &&
      /(?:link|navigation|destination)/i.test(file)
    )
      candidates.push(node.expression);
    ts.forEachChild(node, collect);
  }
  collect(tree);
  const declarationCache = new Map<ts.Identifier, ts.Node | undefined>();
  function declarationOf(node: ts.Identifier): ts.Node | undefined {
    if (declarationCache.has(node)) return declarationCache.get(node);
    let current: ts.Node | undefined = node.parent;
    let found: ts.Node | undefined;
    while (current && !found) {
      found = scopes.get(current)?.get(node.text);
      current = current.parent;
    }
    declarationCache.set(node, found);
    return found;
  }
  const written = new Set<ts.Node>();
  function markWritten(node: ts.Node) {
    if (ts.isIdentifier(node)) {
      const parent = node.parent;
      // 屬性名稱不是變數寫入（obj.href = ... 不影響同名變數 href）。
      const isPropertyName =
        (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
        (ts.isPropertyAssignment(parent) && parent.name === node);
      if (!isPropertyName) {
        const declaration = declarationOf(node);
        if (declaration) written.add(declaration);
      }
    }
    ts.forEachChild(node, markWritten);
  }
  for (const target of writeTargets) markWritten(target);
  // 不追蹤使用點的資料流；可變宣告一律未知，避免把初始值當成導航值。
  function constantInitializer(node: ts.Identifier): ts.Expression | undefined {
    const declaration = declarationOf(node);
    if (declaration && written.has(declaration)) return undefined;
    if (
      declaration &&
      ts.isVariableDeclaration(declaration) &&
      ts.isVariableDeclarationList(declaration.parent) &&
      (declaration.parent.flags & ts.NodeFlags.Const) !== 0
    )
      return declaration.initializer;
    return undefined;
  }
  const unknownScalar = Symbol('unknown');
  type Scalar = string | number | boolean | null | undefined | typeof unknownScalar;
  function scalar(node: ts.Expression, seen = new Set<ts.Node>()): Scalar {
    if (seen.has(node)) return unknownScalar;
    const next = new Set(seen).add(node);
    if (
      ts.isParenthesizedExpression(node) ||
      ts.isAsExpression(node) ||
      ts.isNonNullExpression(node) ||
      ts.isSatisfiesExpression(node)
    )
      return scalar(node.expression, next);
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
    if (ts.isNumericLiteral(node)) return Number(node.text);
    if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
    if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
    if (node.kind === ts.SyntaxKind.NullKeyword) return null;
    if (ts.isVoidExpression(node)) return undefined;
    if (ts.isIdentifier(node)) {
      const initializer = constantInitializer(node);
      return initializer ? scalar(initializer, next) : unknownScalar;
    }
    return unknownScalar;
  }
  type Value = string | undefined;
  const dynamic = '__dynamic__';
  function combine(left: Value[], right: Value[]): Value[] {
    if (left.length * right.length > 256) return [undefined];
    return left.flatMap((a) =>
      right.map((b) => (a === undefined || b === undefined ? undefined : a + b)),
    );
  }
  function resolve(node: ts.Expression, seen = new Set<ts.Node>()): Value[] {
    if (seen.has(node)) return [undefined];
    const next = new Set(seen).add(node);
    if (
      ts.isParenthesizedExpression(node) ||
      ts.isAsExpression(node) ||
      ts.isNonNullExpression(node) ||
      ts.isSatisfiesExpression(node)
    )
      return resolve(node.expression, next);
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return [node.text];
    if (ts.isConditionalExpression(node))
      return [...resolve(node.whenTrue, next), ...resolve(node.whenFalse, next)];
    if (ts.isBinaryExpression(node)) {
      if (
        [
          ts.SyntaxKind.BarBarToken,
          ts.SyntaxKind.AmpersandAmpersandToken,
          ts.SyntaxKind.QuestionQuestionToken,
        ].includes(node.operatorToken.kind)
      ) {
        const left = scalar(node.left);
        if (left !== unknownScalar) {
          const useRight =
            node.operatorToken.kind === ts.SyntaxKind.BarBarToken
              ? !left
              : node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
                ? Boolean(left)
                : left === null || left === undefined;
          if (useRight) return resolve(node.right, next);
          // false、null 等非字串值不會產生導航路徑。
          return typeof left === 'string' ? [left] : [];
        }
        return [...resolve(node.left, next), ...resolve(node.right, next)];
      }
      if (node.operatorToken.kind === ts.SyntaxKind.PlusToken)
        return combine(resolve(node.left, next), resolve(node.right, next));
    }
    if (ts.isTemplateExpression(node)) {
      return node.templateSpans.reduce<Value[]>(
        (values, span) =>
          combine(combine(values, resolve(span.expression, next)), [span.literal.text]),
        [node.head.text],
      );
    }
    if (ts.isIdentifier(node)) {
      const initializer = constantInitializer(node);
      if (initializer) return resolve(initializer, next);
      const declaration = declarationOf(node);
      return declaration && ts.isVariableDeclaration(declaration) ? [undefined] : [dynamic];
    }
    // 只有已知保留第一參數頁面路徑的 helper 才可穿透。
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      /^(appendSchoolContext|withSchoolContext)$/.test(node.expression.text) &&
      node.arguments[0]
    )
      return resolve(node.arguments[0], next);
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) return [dynamic];
    return [undefined];
  }
  function emit(expression: ts.Expression) {
    const line = tree.getLineAndCharacterOfPosition(expression.getStart(tree)).line + 1;
    for (const target of new Set(resolve(expression))) {
      // 佔位值必須獨佔路徑段；直接接在頁名後可能是查詢後綴或另一個路徑。
      const pathname = target?.split(/[?#]/)[0];
      if (
        target === undefined ||
        target.startsWith(dynamic) ||
        pathname?.split('/').some((part) => part.includes(dynamic) && part !== dynamic)
      ) {
        unknown.push({
          file,
          line,
          expression: expression.getText(tree),
          reason: '無法靜態推導完整站內目標',
        });
      } else if (target.startsWith('/') && !target.startsWith('//')) {
        links.push({ file, line, target });
      }
    }
  }
  for (const candidate of candidates) emit(candidate);
  return { links, unknown };
}

export function extractLinks(source: string, file: string): InternalLink[] {
  return extractLinkCandidates(source, file).links;
}

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export function appRoute(file: string): string {
  return (
    '/' +
    file
      .split('/')
      .slice(0, -1)
      .filter((part) => !/^\(.*\)$/.test(part) && !part.startsWith('@'))
      .join('/')
  );
}
export function compileRoute(route: string): (target: string) => boolean {
  const segments = route
    .split('/')
    .filter(Boolean)
    .map((part) => {
      if (/^\[\[\.\.\..+\]\]$/.test(part)) return '(?:/[^/]+)*';
      if (/^\[\.\.\..+\]$/.test(part)) return '(?:/[^/]+)+';
      if (/^\[.+\]$/.test(part)) return '/[^/]+';
      if (/^:\w+\*$/.test(part)) return '(?:/[^/]+)*';
      if (/^:\w+$/.test(part)) return '/[^/]+';
      return '/' + escape(part);
    });
  const pattern = new RegExp('^' + (segments.join('') || '/') + '/?$');
  return (target) => pattern.test(target.split(/[?#]/)[0]);
}

export function matchesRoute(target: string, route: string): boolean {
  return compileRoute(route)(target);
}
