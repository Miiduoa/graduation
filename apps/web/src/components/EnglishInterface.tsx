'use client';

import { useEffect } from 'react';
import { createEnglishTranslator, hasChinese, type EnglishTranslator } from '@/lib/englishInterface';
import { useWebLanguage } from '@/lib/useWebLanguage';

const attributes = ['aria-label', 'placeholder', 'title', 'alt', 'aria-description', 'aria-valuetext'];
// Typed or user-authored content keeps its own language.
const skipped = 'script,style,noscript,textarea,code,pre,kbd,[contenteditable=""],[contenteditable="true"],[translate="no"],[data-no-translate]';

let tablePromise: Promise<EnglishTranslator> | null = null;
function loadTranslator() {
  tablePromise ??= import('@/lib/i18n/en.json').then((module) =>
    createEnglishTranslator((module.default ?? module) as Record<string, string>),
  );
  return tablePromise;
}

/**
 * Swaps the page's Chinese copy for English while English is selected and
 * restores it when the reader switches back. React keeps owning the nodes:
 * only text values and a few attributes change, and every later update React
 * makes is translated again.
 */
export function EnglishInterface() {
  const t = useWebLanguage();
  const english = t('zh', 'en') === 'en';

  useEffect(() => {
    if (!english) return;
    let cancelled = false;
    let observer: MutationObserver | null = null;
    let frame = 0;
    const texts = new Map<Text, { zh: string; en: string }>();
    const attrs = new Map<Element, Map<string, { zh: string; en: string }>>();
    let title: { zh: string; en: string } | null = null;
    const pending = new Set<Node>();
    // Server HTML that React has not hydrated yet must keep its text, or
    // hydration fails. React marks the nodes it owns (an element's only text
    // child is marked on the element); retry the rest shortly.
    const deferred = new Set<Element>();
    const started = Date.now();
    let retry = 0;
    let fiberKey: string | undefined;
    function owned(node: Node, retryAt: Element) {
      if (Date.now() - started > 15000) return true;
      if (fiberKey && fiberKey in node) return true;
      const key = Object.keys(node).find((name) => name.startsWith('__reactFiber$'));
      if (key) {
        fiberKey = key;
        return true;
      }
      deferred.add(retryAt);
      return false;
    }

    function translateText(node: Text, translate: EnglishTranslator) {
      const value = node.nodeValue ?? '';
      const known = texts.get(node);
      if (known && value === known.en) return;
      if (!hasChinese(value)) {
        texts.delete(node);
        return;
      }
      const parent = node.parentElement;
      if (!parent || parent.closest(skipped) || !owned(parent.childNodes.length === 1 ? parent : node, parent)) return;
      const en = translate(value);
      if (en === value) return;
      texts.set(node, { zh: value, en });
      node.nodeValue = en;
    }

    function translateAttributes(element: Element, translate: EnglishTranslator) {
      if (element.closest('[translate="no"],[data-no-translate]')) return;
      if (!attributes.some((name) => hasChinese(element.getAttribute(name))) || !owned(element, element)) return;
      for (const name of attributes) {
        const value = element.getAttribute(name);
        if (!value) continue;
        const saved = attrs.get(element)?.get(name);
        if (saved && saved.en === value) continue;
        if (!hasChinese(value)) continue;
        const en = translate(value);
        if (en === value) continue;
        let entry = attrs.get(element);
        if (!entry) attrs.set(element, (entry = new Map()));
        entry.set(name, { zh: value, en });
        element.setAttribute(name, en);
      }
    }

    function walk(root: Node, translate: EnglishTranslator) {
      if (root.nodeType === Node.TEXT_NODE) {
        translateText(root as Text, translate);
        return;
      }
      if (root.nodeType !== Node.ELEMENT_NODE) return;
      const element = root as Element;
      translateAttributes(element, translate);
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
      while (walker.nextNode()) {
        const node = walker.currentNode;
        if (node.nodeType === Node.TEXT_NODE) translateText(node as Text, translate);
        else translateAttributes(node as Element, translate);
      }
    }

    function translateTitle(translate: EnglishTranslator) {
      if (title && document.title === title.en) return;
      if (!hasChinese(document.title)) return;
      const zh = document.title;
      title = { zh, en: translate(zh) };
      document.title = title.en;
    }

    function prune() {
      for (const node of texts.keys()) if (!node.isConnected) texts.delete(node);
      for (const element of attrs.keys()) if (!element.isConnected) attrs.delete(element);
    }

    void loadTranslator().then((translate) => {
      if (cancelled) return;
      document.documentElement.setAttribute('data-interface-language', 'en');
      walk(document.body, translate);
      translateTitle(translate);
      let flushes = 0;
      const flush = () => {
        frame = 0;
        for (const node of pending) if (node.isConnected) walk(node, translate);
        pending.clear();
        translateTitle(translate);
        if (++flushes % 200 === 0) prune();
        scheduleRetry();
      };
      function scheduleRetry() {
        if (retry || !deferred.size) return;
        retry = window.setTimeout(() => {
          retry = 0;
          const nodes = [...deferred];
          deferred.clear();
          for (const node of nodes) if (node.isConnected) walk(node, translate);
          scheduleRetry();
        }, 250);
      }
      scheduleRetry();
      observer = new MutationObserver((records) => {
        for (const record of records) {
          if (record.type === 'characterData') pending.add(record.target);
          else if (record.type === 'attributes') pending.add(record.target);
          else record.addedNodes.forEach((node) => pending.add(node));
          if (record.target.nodeName === 'TITLE') pending.add(record.target);
        }
        if (!frame) frame = requestAnimationFrame(flush);
      });
      observer.observe(document.body, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
        attributeFilter: attributes,
      });
      const titleElement = document.querySelector('title');
      if (titleElement) observer.observe(titleElement, { childList: true, characterData: true, subtree: true });
    });

    return () => {
      cancelled = true;
      observer?.disconnect();
      if (frame) cancelAnimationFrame(frame);
      if (retry) window.clearTimeout(retry);
      document.documentElement.removeAttribute('data-interface-language');
      for (const [node, { zh, en }] of texts) if (node.nodeValue === en) node.nodeValue = zh;
      for (const [element, entries] of attrs) {
        for (const [name, { zh, en }] of entries) if (element.getAttribute(name) === en) element.setAttribute(name, zh);
      }
      if (title && document.title === title.en) document.title = title.zh;
    };
  }, [english]);

  return null;
}
