// 状态列只读 + 在修等待状态 + 工程师信息隔离单测：node assets/status-edit.test.cjs
const assert = require('assert');
const { loadPage } = require('./page-harness.cjs');

let pass = 0, fail = 0;
function ok(name, fn) {
  try { fn(); pass++; console.log('  PASS ' + name); }
  catch (e) { fail++; console.log('  FAIL ' + name + ' -> ' + e.message); }
}

const seed = {
  station_mgmt_data: {
    warrantyOrders: [
      { id: 'WN-100001', registerDate: '2026-11-20', customerName: '客户甲', vehicleInfo: '京A10001', status: '在修', engineer: '刘珍', audit: [] },
      { id: 'WN-100002', registerDate: '2026-11-21', customerName: '客户乙', vehicleInfo: '京A10002', status: '在修', engineer: '罗永豪', audit: [] },
      { id: 'WN-100003', registerDate: '2026-11-22', customerName: '客户丙', vehicleInfo: '京A10003', status: '待质检终检', engineer: '刘珍', audit: [] }
    ],
    nonWarrantyOrders: [
      { id: 'NW-100001', requestDate: '2026-11-22', signedCustomer: '客户丙', plateNumber: '京B10001', status: '在修', repairEngineer: '刘珍', audit: [] },
      { id: 'NW-100002', requestDate: '2026-11-23', signedCustomer: '客户丁', plateNumber: '京B10002', status: '在修', repairEngineer: '罗永豪', audit: [] }
    ],
    unclassifiedOrders: [
      { id: 'U-100001', registerDate: '2026-11-20', customerName: '甲', status: '待归类', engineer: '刘珍' },
      { id: 'U-100002', registerDate: '2026-11-21', customerName: '乙', status: '待归类', engineer: '罗永豪' }
    ],
    engineers: ['刘珍', '罗永豪'], reporters: ['王鹏'], warehouseLogs: [],
    idCounters: { wn: 3, nw: 2, u: 2, wh: 0 }
  },
  af_identity: { name: '刘珍', role: 'TECHNICIAN', at: '' }
};
const HANDLES = {
  read: ['APP', 'ME'],
  write: ['ME'],
  fns: ['REPAIR_SUBSTATES', 'afStatusText', 'afStatusPill', 'afStatusCell', 'afCanEditStatus',
    'openWaitDialog', 'afSetWaitState', 'afNormRepairSub', 'afCanSee',
    'afWarranty', 'afNonWarranty', 'afUnclassified', 'afAllOrders',
    'renderWarrantyRows', 'renderNonWarrantyRows', 'renderAllRows', 'afActionButtons',
    'viewWarranty', 'viewNonWarranty', 'afOpenLinkedOrder']
};
const { els, T, runError, ctx } = loadPage('work-order/index.html', Object.assign({ storage: seed }, HANDLES));
ctx.URLSearchParams = URLSearchParams;

ok('页面无运行错误', () => assert.ok(!runError, runError && runError.message));

ok('在修等待状态固定为三项且文案符合需求', () => {
  assert.strictEqual(JSON.stringify(T.REPAIR_SUBSTATES), JSON.stringify(['等待再次上门', '等待配件到货', '等待客户反馈']));
});

ok('旧细分状态自动归一到新文案', () => {
  assert.strictEqual(T.afNormRepairSub('等配件'), '等待配件到货');
  assert.strictEqual(T.afNormRepairSub('等客户反馈'), '等待客户反馈');
  assert.strictEqual(T.afNormRepairSub('真的在修'), '');
  assert.strictEqual(T.afStatusText('WN', { status: '在修', repairSubStatus: '等配件' }), '在修 · 等待配件到货');
  assert.strictEqual(T.afStatusText('WN', { status: '在修', repairSubStatus: '真的在修' }), '在修');
});

ok('状态列在所有岗位下均为只读徽标，不再出现下拉框', () => {
  for (const role of ['ADMIN', 'DISPATCHER', 'TECHNICIAN']) {
    T.ME = { name: '赵轩', role: role };
    const html = T.renderWarrantyRows([T.APP.warrantyOrders[0]]);
    assert.strictEqual(html.indexOf('status-select'), -1, role + ' 保内出现下拉');
    assert.ok(html.indexOf('status-pill') >= 0, role + ' 保内缺徽标');
    const nw = T.renderNonWarrantyRows([T.APP.nonWarrantyOrders[0]]);
    assert.strictEqual(nw.indexOf('status-select'), -1, role + ' 保外出现下拉');
    const all = T.renderAllRows([{ kind: 'WN', cat: '保内', o: T.APP.warrantyOrders[0] }]);
    assert.strictEqual(all.indexOf('status-select'), -1, role + ' 总览出现下拉');
  }
});

ok('在修工单操作列出现等待按钮，且位于工程师备注与申请协同之间', () => {
  T.ME = { name: '赵轩', role: 'ADMIN' };
  const html = T.renderWarrantyRows([T.APP.warrantyOrders[0]]);
  const iNote = html.indexOf('工程师备注');
  const iWait = html.indexOf('>等待<');
  const iTransfer = html.indexOf('申请协同');
  assert.ok(iNote >= 0 && iWait >= 0 && iTransfer >= 0, '按钮缺失');
  assert.ok(iNote < iWait && iWait < iTransfer, '顺序不正确：' + [iNote, iWait, iTransfer].join(','));
});

ok('非在修工单不显示等待按钮', () => {
  T.ME = { name: '赵轩', role: 'ADMIN' };
  const html = T.renderWarrantyRows([T.APP.warrantyOrders[2]]);
  assert.strictEqual(html.indexOf('>等待<'), -1);
});

ok('等待弹窗列出三个选项并支持取消等待', () => {
  T.ME = { name: '刘珍', role: 'TECHNICIAN' };
  const o = T.APP.warrantyOrders[0];
  o.repairSubStatus = '等待配件到货';
  T.openWaitDialog('WN', o.id);
  const html = els.get('modalContent').innerHTML || '';
  ['1. 等待再次上门', '2. 等待配件到货', '3. 等待客户反馈', '取消等待'].forEach(k => assert.ok(html.indexOf(k) >= 0, '缺 ' + k));
  delete o.repairSubStatus;
});

ok('选择等待状态：主状态保持「在修」，状态列直接显示等待文案，并留审计', () => {
  T.ME = { name: '刘珍', role: 'TECHNICIAN' };
  const o = T.APP.warrantyOrders[0];
  delete o.repairSubStatus;
  T.afSetWaitState('WN', o.id, '等待配件到货');
  assert.strictEqual(o.status, '在修');
  assert.strictEqual(o.repairSubStatus, '等待配件到货');
  const html = T.renderWarrantyRows([o]);
  assert.ok(html.indexOf('在修 · 等待配件到货') >= 0);
  assert.ok(Array.isArray(o.audit) && o.audit.some(a => a.action === 'wait_state' && a.to === '在修 · 等待配件到货'));
});

ok('取消等待后恢复为「在修」，旧值不残留', () => {
  T.ME = { name: '刘珍', role: 'TECHNICIAN' };
  const o = T.APP.warrantyOrders[0];
  T.afSetWaitState('WN', o.id, '');
  assert.strictEqual(o.repairSubStatus, undefined);
  assert.strictEqual(T.afStatusText('WN', o), '在修');
});

ok('技师不能给他人工单设置等待，管理员可以', () => {
  T.ME = { name: '刘珍', role: 'TECHNICIAN' };
  const other = T.APP.warrantyOrders[1];
  const before = other.repairSubStatus;
  T.afSetWaitState('WN', other.id, '等待客户反馈');
  assert.strictEqual(other.repairSubStatus, before);
  T.ME = { name: '赵轩', role: 'ADMIN' };
  T.afSetWaitState('WN', other.id, '等待客户反馈');
  assert.strictEqual(other.repairSubStatus, '等待客户反馈');
  T.ME = { name: '刘珍', role: 'TECHNICIAN' };
});

ok('非在修工单不允许设置等待', () => {
  T.ME = { name: '赵轩', role: 'ADMIN' };
  const o = T.APP.warrantyOrders[2];
  T.afSetWaitState('WN', o.id, '等待再次上门');
  assert.strictEqual(o.repairSubStatus, undefined);
});

ok('保外工单同样支持等待状态', () => {
  T.ME = { name: '刘珍', role: 'TECHNICIAN' };
  const o = T.APP.nonWarrantyOrders[0];
  T.afSetWaitState('NW', o.id, '等待再次上门');
  assert.strictEqual(o.status, '在修');
  assert.strictEqual(o.repairSubStatus, '等待再次上门');
  assert.ok(T.renderNonWarrantyRows([o]).indexOf('在修 · 等待再次上门') >= 0);
});

// ===== 信息隔离 =====
ok('技师列表只见本人参与的保内/保外/未分类工单', () => {
  T.ME = { name: '刘珍', role: 'TECHNICIAN' };
  assert.deepStrictEqual(T.afWarranty().map(o => o.id).sort(), ['WN-100001', 'WN-100003']);
  assert.deepStrictEqual(T.afNonWarranty().map(o => o.id).sort(), ['NW-100001']);
  assert.deepStrictEqual(T.afUnclassified().map(o => o.id).sort(), ['U-100001']);
  assert.strictEqual(T.afAllOrders().length, 4);
});

ok('管理员/中台仍可见全部工单', () => {
  T.ME = { name: '赵轩', role: 'ADMIN' };
  assert.strictEqual(T.afWarranty().length, 3);
  assert.strictEqual(T.afNonWarranty().length, 2);
  assert.strictEqual(T.afUnclassified().length, 2);
  T.ME = { name: '王鹏', role: 'DISPATCHER' };
  assert.strictEqual(T.afAllOrders().length, 7);
});

ok('技师账号即使被误配为全局范围也只看本人', () => {
  T.ME = { name: '刘珍', role: 'TECHNICIAN' };
  const acc = T.AUTH && T.AUTH.get && T.AUTH.get('刘珍');
  const old = acc && acc.scope;
  if (acc) acc.scope = 'all';
  assert.deepStrictEqual(T.afWarranty().map(o => o.id).sort(), ['WN-100001', 'WN-100003']);
  assert.deepStrictEqual(T.afUnclassified().map(o => o.id).sort(), ['U-100001']);
  if (acc) acc.scope = old;
});

ok('协同工程师可见参与的工单', () => {
  T.ME = { name: '罗永豪', role: 'TECHNICIAN' };
  const o = T.APP.warrantyOrders[0];
  o.coEngineers = ['罗永豪'];
  assert.ok(T.afWarranty().some(x => x.id === o.id));
  assert.ok(T.afCanSee('WN', o));
  delete o.coEngineers;
});

ok('技师详情/深链无法打开他人保内工单', () => {
  T.ME = { name: '刘珍', role: 'TECHNICIAN' };
  const other = T.APP.warrantyOrders[1];
  assert.strictEqual(T.afCanSee('WN', other), false);
  T.viewWarranty(other.id);
  let html = els.get('modalContent').innerHTML || '';
  assert.strictEqual(html.indexOf(other.id), -1);
  ctx.location.search = '?kind=WN&id=' + other.id;
  assert.strictEqual(T.afOpenLinkedOrder(), false);
  ctx.location.search = '';
});

ok('技师详情/深链无法打开他人保外工单', () => {
  T.ME = { name: '刘珍', role: 'TECHNICIAN' };
  const other = T.APP.nonWarrantyOrders[1];
  assert.strictEqual(T.afCanSee('NW', other), false);
  T.viewNonWarranty(other.id);
  const html = els.get('modalContent').innerHTML || '';
  assert.strictEqual(html.indexOf(other.id), -1);
  ctx.location.search = '?kind=NW&id=' + other.id;
  assert.strictEqual(T.afOpenLinkedOrder(), false);
  ctx.location.search = '';
});

ok('本人工单详情与深链照常打开', () => {
  T.ME = { name: '刘珍', role: 'TECHNICIAN' };
  const own = T.APP.warrantyOrders[0];
  ctx.location.search = '?kind=WN&id=' + own.id;
  assert.strictEqual(T.afOpenLinkedOrder(), true);
  const html = els.get('modalContent').innerHTML || '';
  assert.ok(html.indexOf(own.id) >= 0);
  ctx.location.search = '';
});

console.log('\n----------------------------------------');
console.log('PASS ' + pass + ' / FAIL ' + fail);
process.exit(fail ? 1 : 0);
