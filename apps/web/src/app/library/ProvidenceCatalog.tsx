'use client';

import { useRef, useState } from 'react';
import { httpsCallable } from 'firebase/functions';
import { ExternalMark } from '@/components/ExternalMark';
import { Button } from '@/components/ui/Button';
import { getCurrentUser, getFunctionsInstance } from '@/lib/firebase';
import styles from './library.module.css';

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

type Book = {
  id: string;
  title: string;
  category: string;
  callNumber: string;
  author: string;
  publisher: string;
  year: string;
  marc: string;
};

// Read the HyLib display list returned by proxyLibraryOpacSearch. Do not use
// server-provided arbitrary URLs or response HTML for the official handoff.
function catalogBooks(payload: unknown): Book[] {
  const response = record(payload);
  const graphql = record(response.graphql);
  const search = record(record(graphql.data).search);
  const rows = record(search.list).values;
  if (
    response.ok !== true ||
    (Array.isArray(graphql.errors) && graphql.errors.length) ||
    !Array.isArray(rows)
  ) {
    throw new Error('Missing catalog results');
  }
  const books = new Map<string, Book>();
  for (const row of rows) {
    const fields = record(row).ref;
    if (!Array.isArray(fields)) continue;
    const values = new Map<string, string>();
    for (const field of fields) {
      const { key, value } = record(field);
      if (typeof key === 'string' && (typeof value === 'number' || typeof value === 'string')) {
        values.set(key, String(value).trim());
      }
    }
    const read = (...keys: string[]) => keys.map((key) => values.get(key)).find(Boolean) || '';
    const id = read('sid', 'biblioId', 'id');
    const title = read('title2pu', 'marcTitle', 'title', 'bookTitle', 'mainTitle');
    if (!/^\d{1,16}$/.test(id) || !title) continue;
    books.set(id, {
      id,
      title,
      category: read('subject', 'category'),
      callNumber: read('callNo', 'callNumber', 'classNo'),
      author: read('author', 'marcAuthor'),
      publisher: read('publisher'),
      year: read('pubyear2', 'publishYear', 'year'),
      marc: read('marc'),
    });
  }
  if (!books.size && (rows.length || Number(record(search.info).total) > 0))
    throw new Error('Unreadable catalog records');
  return [...books.values()];
}

type Search = { keyword: string; field: string };

export function ProvidenceCatalog({ uid, keyword, field }: Search & { uid: string }) {
  const [books, setBooks] = useState<Book[] | 'loading' | 'error' | null>(null);
  const inFlight = useRef(false);

  async function search() {
    if (!keyword || inFlight.current || getCurrentUser()?.uid !== uid) return;
    inFlight.current = true;
    setBooks('loading');
    try {
      const request = httpsCallable<Search, unknown>(
        getFunctionsInstance(),
        'proxyLibraryOpacSearch',
      );
      const { data } = await request({ keyword, field });
      if (getCurrentUser()?.uid === uid) setBooks(catalogBooks(data));
    } catch {
      setBooks('error');
    } finally {
      inFlight.current = false;
    }
  }

  return (
    <>
      {books === 'error' && <p role="alert">館藏查詢暫時無法連線，請重試或前往官方館藏。</p>}
      {Array.isArray(books) && (
        <section className={styles.catalogResults} aria-label="館藏查詢結果">
          <p role="status" className={styles.libraryName}>
            {books.length ? `找到 ${books.length} 筆館藏` : '尚未查到可顯示的館藏'}
          </p>
          {books.map((book) => (
            <details key={book.id} className={styles.bookCard}>
              <summary>
                <span className={styles.cover} aria-hidden="true">
                  <span className={styles.bookIcon} />
                </span>
                <span className={styles.record}>
                  <strong>{book.title}</strong>
                  {[book.category, book.callNumber].filter(Boolean).join(' · ') || book.author}
                </span>
              </summary>
              <div className={styles.bookDetails}>
                {[book.author, book.publisher, book.year].filter(Boolean).join(' · ') ||
                  '書目詳情尚未完整載入'}
                {book.marc && (
                  <details>
                    <summary>MARC 編目資料</summary>
                    <pre>{book.marc}</pre>
                  </details>
                )}
                <a
                  className="btn"
                  target="_blank"
                  rel="noopener noreferrer"
                  href={`https://webpacx.lib.pu.edu.tw/bookDetail?id=${book.id}`}
                >
                  前往館方複本與預約<ExternalMark />
                </a>
              </div>
            </details>
          ))}
        </section>
      )}
      <Button
        type="submit"
        variant="primary"
        loading={books === 'loading'}
        disabled={!keyword}
        onClick={(event) => {
          event.preventDefault();
          void search();
        }}
      >
        {books === 'loading' ? '正在查詢館藏…' : books ? '重新查詢館藏' : '搜尋館藏'}
      </Button>
    </>
  );
}
