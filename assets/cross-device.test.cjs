// 跨设备共享端到端：模拟赵轩、刘晓两台设备，验证各自创建的数据互相可见。
// node assets/cross-device.test.cjs
const assert = require('assert');
const path = require('path');
const os = require('os');
const fs = require('fs');
const { loadPage } = require('./page-harness.cjs');
const RELAY_DIR = process.env.NJ_RELAY_DIR ||
  'C:/Users/81797/WorkBuddy/2026-11-19-13-44-34/dingtalk-relay';
const SHARED = require(path.join(RELAY_DIR, 'shared-state.cjs'));

let pass = 0, fail = 0;
async function ok(name, fn) {
  try { await fn(); pass++; console.log('  PASS ' + name); }
  catch (e) { fail++; console.log('  FAIL ' + name + ' -> ' + e.message); }
}

// 两台设备各自独立的浏览器存储；共用同一个服务端共享副本。
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nj-cross-'));
const sharedStore = SHARED.createStore(path.join(tmp, 'shared.json'));

// 服务端 /state 的内存实现：GET 返回当前，POST 合并后返回权威数据
function relayFetch() {
  return async (url, init) => {
    if (String(url).indexOf('/state') < 0) return { ok: false, status: 404 };
    if (init.method === 'GET') {
      const s = sharedStore.get();
      return { ok: true, status: 200, json: async () => ({
        ok: true, hasData: !!s.data, rev: s.rev, updatedAt: s.updatedAt,
        data: s.data ? { data: s.data } : null
      }) };
    }
    const body = JSON.parse(init.body);
    const r = sharedStore.submit(body);
    return { ok: true, status: 200, json: async () => ({
      ok: true, rev: r.state.rev, updatedAt: r.state.updatedAt, data: r.state.data, persisted: true
    }) };
  };
}

function device(seedAccounts) {
  const seed = {
    station_mgmt_data: {
      warrantyOrders: [], nonWarrantyOrders: [], unclassifiedOrders: [], warehouseLogs: [],
      engineers: ['刘珍', '罗永豪'], reporters: ['王鹏'], idCounters: { wn: 0, nw: 0 }
    },
    nj_accounts: seedAccounts || [],
    af_identity: '',
    af_namebook: { extra: [], hidden: [] }
  };
  const HANDLES = {
    read: ['APP', 'ME'],
    fns: ['saveData', 'afPushShared', 'afPullSharedOnBoot', 'afScheduleSync', 'openWarrantyForm', 'saveWarranty',
      'renderAllOrders', 'afAllOrders', 'afSyncNow']
  };
  return loadPage('work-order/index.html', Object.assign({ storage: seed }, HANDLES, { fetch: relayFetch() }));
}

(async () => {
  console.log('== 跨设备共享端到端 ==');

  const zhaoAccounts = [
    { name: '赵轩', role: 'ADMIN', admin: true, active: true, pwd: { salt: 'x', hash: 'y' }, updatedAt: '2026-11-01T09:00:00Z' }
  ];
  const liuAccounts = [
    { name: '刘晓', role: 'ADMIN', admin: true, active: true, pwd: { salt: 'x', hash: 'z' }, updatedAt: '2026-11-02T09:00:00Z' }
  ];

  let zhao, liu;
  await ok('赵轩的设备就绪（只有赵轩账号）', () => {
    zhao = device(zhaoAccounts);
    assert.ok(zhao.T && zhao.T.APP, '页面未加载');
  });

  await ok('刘晓的设备就绪（只有刘晓账号）', () => {
    liu = device(liuAccounts);
    assert.ok(liu.T && liu.T.APP, '页面未加载');
  });

  // 赵轩在自己设备上建一张保内工单并推送
  await ok('赵轩建单并推送到公共副本', async () => {
    zhao.setInput('f_wn_customerName', '赵轩的客户');
    zhao.setInput('f_wn_vehicleInfo', '123456789012');
    zhao.setInput('f_wn_faultDesc', '赵轩登记的故障');
    zhao.setInput('f_wn_platformNote', '中台备注 from 赵轩');
    zhao.T.saveWarranty('');
    const r = await zhao.T.afPushShared();
    assert.strictEqual(r.ok, true, '推送失败：' + r.msg);
    assert.ok(zhao.T.APP.warrantyOrders.some(o => o.customerName === '赵轩的客户'), '本机未落库');
  });

  // 刘晓建另一张单并推送
  await ok('刘晓建单并推送到公共副本', async () => {
    liu.setInput('f_wn_customerName', '刘晓的客户');
    liu.setInput('f_wn_vehicleInfo', '987654321098');
    liu.setInput('f_wn_faultDesc', '刘晓登记的故障');
    liu.T.saveWarranty('');
    const r = await liu.T.afPushShared();
    assert.strictEqual(r.ok, true, '推送失败：' + r.msg);
  });

  await ok('服务端已合并两人的工单（各一张，互不覆盖）', () => {
    const s = sharedStore.get();
    const names = s.data.station_mgmt_data.warrantyOrders.map(o => o.customerName).sort();
    assert.deepStrictEqual(names, ['刘晓的客户', '赵轩的客户']);
  });

  await ok('服务端已合并两人的账号（赵轩能看到刘晓配的人）', () => {
    const names = sharedStore.get().data.nj_accounts.map(a => a.name).sort();
    assert.deepStrictEqual(names, ['刘晓', '赵轩']);
  });

  // 第三台设备（或赵轩刷新）从公共副本拉取
  let third;
  await ok('新设备/刷新后从公共副本拉到两人的全部数据', async () => {
    third = device([]); // 全新空设备
    const r = await third.T.afPullSharedOnBoot();
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.hasData, true);
    const all = third.T.afAllOrders();
    const names = all.map(x => x.o.customerName).sort();
    assert.strictEqual(JSON.stringify(names), JSON.stringify(['刘晓的客户', '赵轩的客户']));
  });

  await ok('新设备拿到的账号库含两位管理员', () => {
    const db = JSON.parse(third.store.nj_accounts || '[]');
    const raw = Array.isArray(db) ? db : (db.accounts || []);
    const names = raw.map(a => a.name).sort();
    assert.deepStrictEqual(names, ['刘晓', '赵轩']);
  });

  await ok('赵轩刷新后能看到刘晓建的单', async () => {
    await zhao.T.afPullSharedOnBoot();
    assert.ok(zhao.T.APP.warrantyOrders.some(o => o.customerName === '刘晓的客户'), '赵轩拉取后仍看不到刘晓的单');
  });

  await ok('两人改同一张单：后改的覆盖，公共副本只剩一条最新', async () => {
    // 赵轩把"刘晓的客户"这张单改为在修
    const target = zhao.T.APP.warrantyOrders.find(o => o.customerName === '刘晓的客户');
    assert.ok(target, '赵轩设备上没有刘晓的单（说明共享未生效）');
    target.status = '在修';
    target.audit = [{ action: 'start', at: '2026-11-30T09:00:00Z' }];
    zhao.T.saveData(zhao.T.APP);
    const r = await zhao.T.afPushShared();
    assert.strictEqual(r.ok, true);
    const orders = sharedStore.get().data.station_mgmt_data.warrantyOrders;
    const same = orders.filter(o => o.customerName === '刘晓的客户');
    assert.strictEqual(same.length, 1, '同一单出现多条');
    assert.strictEqual(same[0].status, '在修');
  });

  console.log('\n----------------------------------------');
  console.log('PASS ' + pass + ' / FAIL ' + fail);
  process.exit(fail ? 1 : 0);
})();
