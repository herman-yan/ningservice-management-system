/*
 * 待分类工单「先派工、后定类型」回归：
 * ① 操作列派工优先于指定类型；技师不可见派工按钮；
 * ② 派工弹窗只写工程师，类型/状态保持待分类；
 * ③ 详情编辑里的工程师与工单类型必须能保存，改类型时随单带入台账；
 * ④ 新建待分类不再清空工程师；钉钉深链走 U 通道。
 * 运行：node assets/unclassified-dispatch.test.cjs
 */
const { loadPage, group, ok, report } = require('./page-harness.cjs');
const DN = require('./dispatch-notify.js');

const HANDLES = {
  read: ['APP', 'ME', 'lastDispatchNotice'],
  write: ['ME'],
  fns: [
    'afAllOrders', 'renderAllRows', 'afCanSkipQuote',
    'openUnclassifiedDispatchDialog', 'confirmUnclassifiedDispatch',
    'openOrderDetail', 'openWarrantyForm', 'saveUnclassifiedFull',
    'classifyUnclassified', 'saveWarranty', 'showModal', 'closeModal'
  ]
};

const seed = {
  station_mgmt_data: {
    warrantyOrders: [],
    nonWarrantyOrders: [],
    unclassifiedOrders: [
      {
        id: 'U-000001', registerDate: '2026-12-01', customerName: '待分类客户',
        vehicleInfo: '京C00001', faultDesc: '先派人上门', status: '待归类',
        orderType: '待分类', repairType: '乘用车'
      },
      {
        id: 'U-000002', registerDate: '2026-12-02', customerName: '已派工客户',
        vehicleInfo: '京C00002', faultDesc: '类型待定', status: '待归类',
        orderType: '待分类', repairType: '乘用车', engineer: '刘晓'
      }
    ],
    engineers: ['刘晓', '赵轩'], reporters: [], warehouseLogs: [],
    idCounters: { wn: 0, nw: 0, u: 2 }
  },
  af_identity: { name: '王鹏', role: 'ADMIN', at: '' }
};

(async () => {
  const { T, get, setInput } = loadPage('work-order/index.html', Object.assign({ storage: seed }, HANDLES));
  ok('页面脚本在伪 DOM 中完整跑通', !!T.APP && !!T.renderAllRows, T.runError ? String(T.runError) : '');

  group('1. 操作列：派工优先于指定类型');
  const rows = T.renderAllRows(T.afAllOrders().filter(x => x.kind === 'U'));
  const iDispatch = rows.indexOf('openUnclassifiedDispatchDialog');
  const iType = rows.indexOf('openSpecifyTypeDialog');
  ok('派工按钮出现在指定类型之前', iDispatch >= 0 && iType >= 0 && iDispatch < iType);
  ok('派工为主按钮，指定类型为次按钮',
    /btn btn-sm btn-primary" onclick="openUnclassifiedDispatchDialog/.test(rows) &&
    /btn btn-sm btn-outline" onclick="openSpecifyTypeDialog/.test(rows));
  ok('已派工单显示改派工程师', rows.indexOf('改派工程师') >= 0);
  T.ME = { name: '刘珍', role: 'TECHNICIAN' };
  ok('技师无派工权限', T.afCanSkipQuote() === false);
  T.openUnclassifiedDispatchDialog('U-000001');
  ok('技师直接调用派工被拒绝', (get('modalContent').innerHTML || '').indexOf('派工（待分类）') < 0);
  T.ME = { name: '王鹏', role: 'ADMIN' };

  group('2. 派工弹窗只派工程师，不上类型');
  T.openUnclassifiedDispatchDialog('U-000001');
  let html = get('modalContent').innerHTML || '';
  ok('弹窗标题为派工（待分类）', html.indexOf('派工（待分类）') >= 0);
  ok('弹窗含工程师下拉与备注', !!get('u_dispatch_eng') && !!get('u_dispatch_note'));
  ok('明确说明类型保持不变', html.indexOf('工单类型保持不变') >= 0);
  get('u_dispatch_eng').value = '刘晓';
  get('u_dispatch_note').value = '客户约明天上午上门';
  T.confirmUnclassifiedDispatch('U-000001');
  const u1 = T.APP.unclassifiedOrders.find(o => o.id === 'U-000001');
  ok('工程师写入待分类工单', u1.engineer === '刘晓');
  ok('工单类型仍是待分类', u1.orderType === '待分类');
  ok('状态仍是待归类，未提前进台账', u1.status === '待归类' && T.APP.warrantyOrders.length === 0 && T.APP.nonWarrantyOrders.length === 0);
  ok('派工写入操作留痕', u1.audit.some(a => a.action === 'dispatch' && /先派工/.test(a.note || '')));
  ok('中台备注追加未覆盖', /先派人上门/.test(u1.faultDesc || '') && /客户约明天上午上门/.test(u1.platformNote || ''));
  ok('触发钉钉派工提醒且走 U 通道',
    !!T.lastDispatchNotice && T.lastDispatchNotice.kind === 'U' && T.lastDispatchNotice.engineer === '刘晓');
  T.openUnclassifiedDispatchDialog('U-000001');
  ok('已派工单弹窗显示改派工程师', (get('modalContent').innerHTML || '').indexOf('改派工程师（待分类）') >= 0);
  ok('工程师下拉回填当前工程师', get('u_dispatch_eng').value === '刘晓');
  T.closeModal();

  group('3. 详情编辑：工程师与类型都能保存');
  T.openOrderDetail('U', 'U-000002');
  ok('点工单号打开的是完整编辑表单', !!get('f_wn_engineer') && !!get('f_wn_orderType'));
  setInput('f_wn_customerName', '已派工客户');
  setInput('f_wn_faultDesc', '类型待定');
  setInput('f_wn_engineer', '赵轩');
  setInput('f_wn_orderType', '待分类');
  T.saveUnclassifiedFull('U-000002');
  const u2 = T.APP.unclassifiedOrders.find(o => o.id === 'U-000002');
  ok('详情里改工程师已落库', !!u2 && u2.engineer === '赵轩');
  ok('保持待分类时仍在未分类池', !!u2 && u2.orderType === '待分类' && u2.status === '待归类');
  ok('编辑留痕记录工程师变更', u2.audit.some(a => a.action === 'edit' && /赵轩/.test(a.note || '')));

  group('4. 详情里补设类型：随单带入台账');
  T.openOrderDetail('U', 'U-000002');
  setInput('f_wn_customerName', '已派工客户');
  setInput('f_wn_faultDesc', '类型待定');
  setInput('f_wn_engineer', '赵轩');
  setInput('f_wn_orderType', '保内');
  T.saveUnclassifiedFull('U-000002');
  // 归类会重新生成 WN 编号，用客户 + 类型定位新单。
  const moved = T.APP.warrantyOrders.find(o => o.customerName === '已派工客户' && o.orderType === '保内');
  ok('改类型后进入保内台账', !!moved && !T.APP.unclassifiedOrders.some(o => o.id === 'U-000002'));
  ok('工程师随单带入保内台账', moved && moved.engineer === '赵轩');
  ok('保内状态为已接单（无需再次派工）', moved && moved.status === '已接单');
  ok('工单类型保留用户所选', moved && moved.orderType === '保内');
  ok('归类留痕写明随单工程师', moved && moved.audit.some(a => a.action === 'classify' && /赵轩/.test(a.note || '')));

  group('5. 新建待分类不清空工程师');
  T.openWarrantyForm();
  setInput('f_wn_registerDate', '2026-12-03');
  setInput('f_wn_customerName', '新建待分类客户');
  setInput('f_wn_faultDesc', '先派人后定类型');
  setInput('f_wn_orderType', '待分类');
  setInput('f_wn_engineer', '刘晓');
  T.saveWarranty('');
  const fresh = T.APP.unclassifiedOrders.find(o => o.customerName === '新建待分类客户');
  ok('新建待分类保留填报工程师', !!fresh && fresh.engineer === '刘晓');
  ok('新建待分类状态仍为待归类', fresh && fresh.status === '待归类' && fresh.orderType === '待分类');

  group('6. 钉钉提醒待分类深链');
  const payload = DN.buildPayload('待分类', {
    id: 'U-000001', customerName: '待分类客户', vehicleInfo: '京C00001', faultDesc: '先派人'
  }, '刘晓', '王鹏', new Date(), { siteUrl: 'https://example.test/work-order/' });
  ok('消息类型标为待分类', payload.kind === '待分类');
  ok('深链使用 U 通道', /kind=U&id=U-000001/.test(payload.url));
  ok('客户与车辆取待分类字段', payload.customer === '待分类客户' && payload.vehicle === '京C00001');
  ok('保内/保外原有深链未受影响',
    /kind=WN/.test(DN.orderUrl('保内', 'WN-1', 'https://example.test/')) &&
    /kind=NW/.test(DN.orderUrl('保外', 'NW-1', 'https://example.test/')));

  const failed = report('unclassified dispatch');
  process.exitCode = failed ? 1 : 0;
})().catch(e => { console.error(e); process.exitCode = 1; });
