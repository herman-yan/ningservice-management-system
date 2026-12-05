/*
 * 2026-12-05 「清空全部工单后重新导入」配套回归网
 * 运行：node assets/clear-data-reload.test.cjs
 *
 * 背景：云端 /state 按 id 合并、不认删除，清空必须 force 整包覆盖；
 * 本机除主账 station_mgmt_data 外还有独立墓碑键 af_deleted_ids，
 * 不清墓碑会让重新导入生成的同编号单被自动拉取剔除（导入了却看不见）。
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const ROOT = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const idx = read('work-order/index.html');
const S = require('./shared-store.js');

let pass = 0, fail = 0;
const queue = [];
function ok(name, fn) {
  queue.push(Promise.resolve().then(fn)
    .then(() => { pass++; console.log('  ok   ' + name); })
    .catch(e => { fail++; console.log('  FAIL ' + name + ' -> ' + (e && e.message)); }));
}

function mkStore(init) {
  const m = new Map(Object.entries(init || {}));
  return {
    getItem: k => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: k => m.delete(k)
  };
}

const CLOUD_EMPTY = {
  station_mgmt_data: {
    warrantyOrders: [], nonWarrantyOrders: [], unclassifiedOrders: [],
    warehouseLogs: [], engineers: ['杨国志'], reporters: ['王鹏'], idCounters: {}
  },
  nj_accounts: [{ name: '赵轩', role: 'ADMIN' }],
  af_namebook: { extra: [], hidden: [] }
};

// ---------- 1. 页面静态：清墓碑修复 ----------
ok('AF_DELETED_KEY 在 afReloadSeedData 之前定义（作用域安全）', () => {
  const a = idx.indexOf('const AF_DELETED_KEY');
  const b = idx.indexOf('async function afReloadSeedData');
  assert.ok(a >= 0 && b >= 0 && a < b, `定义位置 ${a} / 使用位置 ${b}`);
});
ok('重新载入台账同时清主账与删除墓碑', () => {
  const fn = idx.slice(idx.indexOf('async function afReloadSeedData'), idx.indexOf('// ===== 登录门接管启动'));
  assert.ok(fn.includes('removeItem(STORAGE_KEY)'), '未清主账');
  assert.ok(fn.includes('removeItem(AF_DELETED_KEY)'), '未清墓碑');
  assert.ok(fn.includes('initApp()'), '未重新载入');
});
ok('按钮 title 与确认文案已改为「公共台账 / 重新导入」', () => {
  assert.ok(idx.includes('清空本机工单数据并重新载入公共台账（重新导入前请先点这里）'));
  assert.ok(idx.includes('此操作后即可重新导入'));
  assert.strictEqual(idx.includes('重新载入站点台账'), false, '旧文案残留');
});
ok('页面内联脚本语法通过（含本次改动）', () => {
  const blocks = [...idx.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  assert.ok(blocks.length > 0);
  new vm.Script(blocks.join('\n;\n'));
});
ok('未回退上一轮修复（本地 SheetJS / 客户可输入 / 归类状态兜底）', () => {
  assert.ok(!idx.includes('cdn.sheetjs.com'));
  assert.ok(idx.includes('customerInputHtml(selected, listId, inputId)'));
  assert.ok(idx.includes('afUnclassifiedStatusFor'));
});

// ---------- 2. 同步层：force 清空与自动拉取 ----------
ok('packLocal 对空账打包出三类空数组且保留名单', () => {
  const st = mkStore({ station_mgmt_data: JSON.stringify(CLOUD_EMPTY.station_mgmt_data) });
  const packed = S.packLocal(st, { stampTouched: false });
  const s = packed.data.station_mgmt_data;
  assert.strictEqual(s.warrantyOrders.length, 0);
  assert.strictEqual(s.nonWarrantyOrders.length, 0);
  assert.strictEqual(s.unclassifiedOrders.length, 0);
  assert.deepStrictEqual(s.engineers, ['杨国志']);
  assert.deepStrictEqual(s.reporters, ['王鹏']);
});
ok('push({force:true}) 在提交体上带 force 标记（服务端才整包覆盖）', async () => {
  const st = mkStore({ station_mgmt_data: JSON.stringify(CLOUD_EMPTY.station_mgmt_data) });
  let seen = null;
  await S.push(st, {
    force: true,
    fetchImpl: async (url, init) => {
      seen = JSON.parse(init.body);
      return { ok: true, status: 200, json: async () => ({ ok: true, rev: 125, persisted: true, data: CLOUD_EMPTY }) };
    }
  });
  assert.ok(seen, '未产生提交体');
  assert.strictEqual(seen.force, true, 'force 标记缺失，服务端会按 id 合并导致清空失败');
  assert.strictEqual(seen.data.station_mgmt_data.warrantyOrders.length, 0);
  assert.strictEqual(seen.data.station_mgmt_data.nonWarrantyOrders.length, 0);
  assert.strictEqual(seen.data.station_mgmt_data.unclassifiedOrders.length, 0);
});
ok('本机已清空 + 云端空账 → applyToLocal 会写回（sharedApplied=true，不灌种子）', () => {
  const st = mkStore({});
  const out = S.applyToLocal(st, CLOUD_EMPTY);
  assert.strictEqual(out.orders, true);
  const d = JSON.parse(st.getItem('station_mgmt_data'));
  assert.strictEqual(d.warrantyOrders.length, 0);
  assert.strictEqual(d.nonWarrantyOrders.length, 0);
  assert.strictEqual(d.unclassifiedOrders.length, 0);
});
ok('本机仍存旧数据 + 云端空账 → applyToLocal 不覆盖（故必须点「重新载入台账」）', () => {
  const old = JSON.stringify({ warrantyOrders: [{ id: 'WN-1' }], nonWarrantyOrders: [], unclassifiedOrders: [] });
  const st = mkStore({ station_mgmt_data: old });
  const out = S.applyToLocal(st, CLOUD_EMPTY);
  assert.strictEqual(out.orders, false, '保护条件被破坏会把旧账抹掉');
  assert.strictEqual(st.getItem('station_mgmt_data'), old);
});

// ---------- 3. 墓碑：证明「不清会出事」 ----------
ok('墓碑存在时，拉取到的同编号新单会被剔除', () => {
  const cloud = { unclassifiedOrders: [{ id: 'U-000001' }], warrantyOrders: [], nonWarrantyOrders: [] };
  const out = S.stripDeleted(cloud, { 'U-000001': '2026-12-04T00:00:00Z' });
  assert.strictEqual(out.unclassifiedOrders.length, 0);
});
ok('墓碑清空后，同编号新单正常保留（证明必须清 af_deleted_ids）', () => {
  const cloud = { unclassifiedOrders: [{ id: 'U-000001' }], warrantyOrders: [], nonWarrantyOrders: [] };
  const out = S.stripDeleted(cloud, {});
  assert.strictEqual(out.unclassifiedOrders.length, 1);
  assert.strictEqual(S.stripDeleted(cloud, null).unclassifiedOrders.length, 1);
});
ok('STORAGE.deleted 键名固定为 af_deleted_ids', () => {
  assert.strictEqual(S.STORAGE.deleted, 'af_deleted_ids');
});

// ---------- 4. 防复活守卫：公共副本可达时不得灌站点种子 ----------
ok('initApp 记录 sharedReachable 并用于种子载入守卫', () => {
  assert.ok(idx.includes('let sharedReachable = false;'));
  assert.ok(idx.includes('sharedReachable = !!(sr && sr.ok);'));
  assert.ok(idx.includes('if ((!hasData || DATA_STALE) && !sharedApplied && !sharedReachable) {'),
    '种子载入条件缺少 !sharedReachable 守卫');
  const guard = idx.indexOf('if ((!hasData || DATA_STALE) && !sharedApplied && !sharedReachable)');
  const seedFetch = idx.indexOf("fetch(base + 'data_wn.json')");
  assert.ok(guard >= 0 && seedFetch > guard, '种子载入仍在该 if 之外');
});
ok('守卫注释说明「清空后重新导入」场景', () => {
  assert.ok(idx.includes('否则「清空台账后重新导入」会被旧种子数据复活'));
});

(async () => {
  await Promise.all(queue);
  console.log(`\n${pass} PASS / ${fail} FAIL`);
  if (fail) process.exit(1);
})();
