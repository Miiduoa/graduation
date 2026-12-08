'use strict';

const { FieldValue } = require('firebase-admin/firestore');

function isDeleteSentinel(value) {
  return value && typeof value.isEqual === 'function' && value.isEqual(FieldValue.delete());
}

function watchMemoryDb(seed = {}) {
  const docs = new Map(Object.entries(seed));

  function snapshot(path) {
    const data = docs.get(path);
    return {
      id: path.split('/').pop(),
      ref: ref(path),
      exists: data !== undefined,
      data: () => data,
      get(field) {
        if (data == null) return undefined;
        return String(field)
          .split('.')
          .reduce((row, key) => row?.[key], data);
      },
    };
  }

  function applyUpdate(prev, data) {
    const next = { ...prev };
    for (const [key, value] of Object.entries(data)) {
      if (isDeleteSentinel(value)) delete next[key];
      else next[key] = value;
    }
    return next;
  }

  function children(colPath) {
    const prefix = colPath + '/';
    const depth = colPath.split('/').length + 1;
    return [...docs.keys()]
      .filter((path) => path.startsWith(prefix) && path.split('/').length === depth)
      .map((path) => snapshot(path));
  }

  function matches(snap, filters) {
    return filters.every(({ field, op, value }) => {
      const actual = snap.get(field);
      if (op === '==') return actual === value;
      if (op === '<=') return actual <= value;
      if (op === '>=') return actual >= value;
      if (op === '<') return actual < value;
      if (op === '>') return actual > value;
      return false;
    });
  }

  function runQuery(colPath, filters, limitCount) {
    const rows = children(colPath)
      .filter((snap) => matches(snap, filters))
      .slice(0, limitCount);
    return { docs: rows, size: rows.length, empty: rows.length === 0 };
  }

  function query(colPath, filters = [], limitCount = Infinity) {
    return {
      kind: 'query',
      path: colPath,
      filters,
      limitCount,
      where(field, op, value) {
        return query(colPath, [...filters, { field, op, value }], limitCount);
      },
      orderBy() {
        return query(colPath, filters, limitCount);
      },
      limit(count) {
        return query(colPath, filters, count);
      },
      async get() {
        return runQuery(colPath, filters, limitCount);
      },
    };
  }

  function collection(path) {
    const parts = path.split('/');
    return {
      path,
      id: parts[parts.length - 1],
      parent: parts.length > 1 ? ref(parts.slice(0, -1).join('/')) : null,
      doc(id) {
        return ref(path + '/' + id);
      },
      where(field, op, value) {
        return query(path, [{ field, op, value }]);
      },
      orderBy() {
        return query(path);
      },
      limit(count) {
        return query(path, [], count);
      },
      async get() {
        return runQuery(path, [], Infinity);
      },
    };
  }

  function ref(path) {
    const parts = path.split('/');
    return {
      path,
      id: parts[parts.length - 1],
      parent: parts.length > 1 ? collection(parts.slice(0, -1).join('/')) : null,
      collection(name) {
        return collection(path + '/' + name);
      },
      async get() {
        return snapshot(path);
      },
      async set(data, opts = {}) {
        docs.set(
          path,
          opts.merge && docs.has(path) ? { ...docs.get(path), ...data } : { ...data },
        );
      },
      async update(data) {
        if (!docs.has(path)) throw new Error('missing document');
        docs.set(path, applyUpdate(docs.get(path), data));
      },
    };
  }

  function write(type, reference, data, opts = {}) {
    const path = reference.path;
    if (type === 'create' && docs.has(path)) throw new Error('already exists');
    if (type === 'update' && !docs.has(path)) throw new Error('missing document');
    if (type === 'create') docs.set(path, { ...data });
    else if (type === 'set')
      docs.set(path, opts.merge && docs.has(path) ? { ...docs.get(path), ...data } : { ...data });
    else docs.set(path, applyUpdate(docs.get(path), data));
  }

  return {
    docs,
    doc: ref,
    collection,
    async getAll(...args) {
      return args.filter((item) => item && typeof item.path === 'string').map((item) => snapshot(item.path));
    },
    async runTransaction(callback) {
      const tx = {
        get: async (target) =>
          target?.kind === 'query'
            ? runQuery(target.path, target.filters, target.limitCount)
            : snapshot(target.path),
        getAll: async (...args) =>
          args.filter((item) => item && typeof item.path === 'string').map((item) => snapshot(item.path)),
        create: (reference, data) => write('create', reference, data),
        set: (reference, data, opts) => write('set', reference, data, opts),
        update: (reference, data) => write('update', reference, data),
      };
      return callback(tx);
    },
  };
}

module.exports = { watchMemoryDb };
