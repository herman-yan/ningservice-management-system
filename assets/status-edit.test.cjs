// 状态列编辑 + 在修细分状态单测：node assets/status-edit.test.cjs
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
      { id: 'WN-100002', registerDate: '2026-11-21', customerName: '客户乙', vehicleInfo: '京A10002', status: '待客户确认', statusRaw: '旧口径', engineer: '罗永豪', audit: [] }
    ],
    nonWarrantyOrders: [
      { id: 'NW-100001', requestDate: '2026-11-22', signedCustomer: '客户丙', plateNumber: '京B10001', status: '报价确认', repairEngineer: '刘珍', audit: [] }
    ],
    unclassifiedOrders: [],
    engineers: ['刘珍', '罗永豪'], reporters: ['王鹏'], warehouseLogs: [],
    idCounters: { wn: 2, nw: 1, u: 0, wh: 0 }
  },
  af_identity: { name: '刘珍', role: 'TECHNICIAN', at: '' }
};
const HANDLES = {
  read: ['APP', 'ME'],
  write: ['ME'],
  fns: ['REPAIR_SUBSTATES', 'afStatusText', 'afStatusPill', 'afStatusCell', 'afCanEditStatus',
    'afSetStatusFromCell', 'renderWarrantyRows', 'renderNonWarrantyRows', 'renderAllRows']
};
const { T, runError } = loadPage('work-order/index.html', Object.assign({ storage: seed }, HANDLES));

ok('页面无运行错误', () => assert.ok(!runError, runError && runError.message));

ok('在修细分状态固定为三项', () => {
  assert.strictEqual(JSON.stringify(T.REPAIR_SUBSTATES), JSON.stringify(['真的在修', '等配件', '等客户反馈']));
});

ok('状态展示合并主状态与细分状态', () => {
  const o = { status: '在修', repairSubStatus: '等配件' };
  assert.strictEqual(T.afStatusText('WN', o), '在修 · 等配件');
  assert.ok(T.afStatusPill('WN', o).indexOf('在修 · 等配件') >= 0);
  delete o.repairSubStatus;
  assert.strictEqual(T.afStatusText('WN', o), '在修');
});

ok('权限：中台/管理员全量可改，技师仅本人参与工单', () => {
  const own = T.APP.warrantyOrders[0];
  const other = T.APP.warrantyOrders[1];
  T.ME = { name: '赵轩', role: 'ADMIN' };
  assert.strictEqual(T.afCanEditStatus('WN', own), true);
  assert.strictEqual(T.afCanEditStatus('WN', other), true);
  T.ME = { name: '王鹏', role: 'DISPATCHER' };
  assert.strictEqual(T.afCanEditStatus('WN', other), true);
  T.ME = { name: '刘珍', role: 'TECHNICIAN' };
  assert.strictEqual(T.afCanEditStatus('WN', own), true);
  assert.strictEqual(T.afCanEditStatus('WN', other), false);
  T.ME = { name: '张监管', role: 'AUDITOR' };
  assert.strictEqual(T.afCanEditStatus('WN', own), false);
  T.ME = { name: '刘珍', role: 'TECHNICIAN' };
});

ok('有权限时状态列渲染为可编辑下拉，含在修细分项', () => {
  T.ME = { name: '赵轩', role: 'ADMIN' };
  const html = T.renderWarrantyRows([T.APP.warrantyOrders[0]]);
  assert.ok(html.indexOf('class="status-select"') >= 0);
  assert.ok(html.indexOf('value="sub:等配件"') >= 0);
  assert.ok(html.indexOf('value="sub:等客户反馈"') >= 0);
  assert.ok(html.indexOf('value="sub:真的在修"') >= 0);
  assert.ok(html.indexOf("afSetStatusFromCell('WN'") >= 0);
});

ok('无权限时状态列仍为只读徽标', () => {
  T.ME = { name: '王鹏', role: 'REPORTER' };
  const html = T.renderWarrantyRows([T.APP.warrantyOrders[0]]);
  assert.strictEqual(html.indexOf('status-select'), -1);
  assert.ok(html.indexOf('status-pill') >= 0);
  T.ME = { name: '赵轩', role: 'ADMIN' };
});

ok('改为在修细分状态：主状态仍为在修，细分与审计留痕', () => {
  const o = T.APP.warrantyOrders[0];
  o.status = '已接单';
  delete o.repairSubStatus;
  T.afSetStatusFromCell('WN', o.id, 'sub:等配件');
  assert.strictEqual(o.status, '在修');
  assert.strictEqual(o.repairSubStatus, '等配件');
  assert.strictEqual(o.statusEditor, '赵轩');
  assert.ok(Array.isArray(o.audit) && o.audit.some(a => a.action === 'status_edit' && a.to === '在修 · 等配件'));
});

ok('改回主状态时清除细分状态与旧状态留痕', () => {
  const o = T.APP.warrantyOrders[0];
  o.statusRaw = '旧值';
  T.afSetStatusFromCell('WN', o.id, 'status:待质检终检');
  assert.strictEqual(o.status, '待质检终检');
  assert.strictEqual(o.repairSubStatus, undefined);
  assert.strictEqual(o.statusRaw, undefined);
});

ok('保外工单同样可在状态列编辑在修细分', () => {
  const o = T.APP.nonWarrantyOrders[0];
  o.status = '报价确认';
  T.afSetStatusFromCell('NW', o.id, 'sub:真的在修');
  assert.strictEqual(o.status, '在修');
  assert.strictEqual(o.repairSubStatus, '真的在修');
  const html = T.renderNonWarrantyRows([o]);
  assert.ok(html.indexOf('value="sub:等客户反馈"') >= 0);
});

ok('技师改非本人工单状态被拒绝', () => {
  T.ME = { name: '刘珍', role: 'TECHNICIAN' };
  const o = T.APP.warrantyOrders[1];
  const before = o.status;
  T.afSetStatusFromCell('WN', o.id, 'status:已竣工');
  assert.strictEqual(o.status, before);
  T.ME = { name: '赵轩', role: 'ADMIN' };
});

ok('总览状态列也使用可编辑版本', () => {
  const html = T.renderAllRows([{ kind: 'WN', cat: '保内', o: T.APP.warrantyOrders[0] }]);
  assert.ok(html.indexOf('class="status-select"') >= 0);
});

console.log('\n----------------------------------------');
console.log('PASS ' + pass + ' / FAIL ' + fail);
process.exit(fail ? 1 : 0);
