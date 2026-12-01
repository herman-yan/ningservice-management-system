/*
 * 工单总览分类列 + 待分类转保外免报价派工回归
 * 运行：node assets/category-skip-quote.test.cjs
 */
const { loadPage, group, ok, report } = require('./page-harness.cjs');
const A = require('./aftersales-guardrails.js');

const HANDLES = {
  read: ['APP', 'ME'],
  write: ['ME'],
  fns: [
    'afAllOrders', 'renderAllRows', 'afTypeCell',
    'afCanSkipQuote', 'afActionButtons', 'afCommit', 'afOpenAction',
    'openClassifySkipQuoteDialog', 'confirmClassifySkipQuote',
    'openSkipQuoteModal', 'confirmSkipQuote', 'afFindOrder'
  ]
};

const seedData = {
  warrantyOrders: [
    {
      id: 'WN-000001', registerDate: '2026-11-30', customerName: '测试客户甲',
      vehicleInfo: '京A00001', faultDesc: 'EU5 检测', repairType: '乘用车',
      orderType: 'EU5检测', status: '未派工', engineer: ''
    }
  ],
  nonWarrantyOrders: [
    {
      id: 'NW-000001', registerDate: '2026-11-29', signedCustomer: '乙公司',
      plateNumber: '京B00001', faultDesc: '报价后再修', status: '待客户确认',
      quoteTotal: '12000', quoteReceivable: '12000', repairEngineer: ''
    },
    {
      id: 'NW-000002', registerDate: '2026-11-28', signedCustomer: '丙公司',
      plateNumber: '京B00002', faultDesc: '弹窗派工', status: '待客户确认',
      repairEngineer: ''
    }
  ],
  unclassifiedOrders: [
    {
      id: 'U-000001', registerDate: '2026-12-01', customerName: '待分类客户',
      vehicleInfo: '京C00001', faultDesc: '先建待分类，后续确认保外且免报价',
      status: '待归类', category: '未分类', repairType: '乘用车', orderType: '待分类'
    }
  ],
  engineers: ['刘晓', '赵轩'],
  warehouseLogs: [],
  reporters: [],
  idCounters: { wn: 1, nw: 2, u: 1, wh: 1 }
};

const seed = {
  station_mgmt_data: seedData,
  af_identity: { name: '赵轩', role: 'ADMIN', at: '' }
};

(async () => {
  group('1. 总览分类列改为维修类型 + 工单类型');
  const { els, T, get } = loadPage('work-order/index.html', Object.assign({ storage: seed }, HANDLES));
  ok('页面脚本在伪 DOM 中完整跑通', !!T.APP && !!T.renderAllRows, T.runError ? String(T.runError) : '');
  const rows = T.renderAllRows(T.afAllOrders());
  ok('保内单展示「乘用车 - EU5检测」', rows.indexOf('乘用车 - EU5检测') >= 0);
  ok('不再把保内/保外徽标当作分类列内容', rows.indexOf('<td><span style="display:inline-block;padding:2px 8px;border-radius:10px;font-size:12px;font-weight:600;background:#dbeafe') < 0);
  ok('待分类单有可读兜底，不出现空白或 HTML 标签泄漏', rows.indexOf('乘用车 - 待分类') >= 0 && rows.indexOf('&lt;span') < 0);

  group('2. 保外免报价派工：状态机与岗位门控');
  const skip = A.allowedTransitions('NW', '待客户确认').find(t => t.action === 'skip_quote');
  ok('待客户确认新增跳过报价直接派工动作', !!skip && skip.to === '在修' && skip.requiresEngineer === true);
  ok('报价确认动作仍保留', A.allowedTransitions('NW', '待客户确认').some(t => t.action === 'quote_confirm'));
  T.ME = { name: '王鹏', role: 'DISPATCHER' };
  ok('调度可见免报价派工按钮', T.afActionButtons('NW', T.APP.nonWarrantyOrders[0]).indexOf('skip_quote') >= 0);
  T.ME = { name: '刘珍', role: 'TECHNICIAN' };
  ok('技师不可见免报价派工按钮', T.afActionButtons('NW', T.APP.nonWarrantyOrders[0]).indexOf('skip_quote') < 0);
  ok('技师直接调用也被护栏拒绝', A.applyTransition(
    Object.assign({}, T.APP.nonWarrantyOrders[0], { _flowKind: 'NW' }),
    skip, { name: '刘珍', role: 'TECHNICIAN' }, { engineer: '刘珍' }
  ).ok === false);

  group('3. 保外待客户确认 → 在修（跳过报价）');
  T.ME = { name: '王鹏', role: 'DISPATCHER' };
  T.afCommit('NW', 'NW-000001', 'skip_quote', {});
  const n1 = T.APP.nonWarrantyOrders.find(o => o.id === 'NW-000001');
  ok('未选工程师不流转', n1.status === '待客户确认');
  T.afCommit('NW', 'NW-000001', 'skip_quote', { engineer: '刘晓', note: '客户免报价' });
  ok('跳过后直接进入在修并写入维修工程师', n1.status === '在修' && n1.repairEngineer === '刘晓');
  ok('开工日期与免报价标记已落库', !!n1.startDate && n1.quoteSkipped === true && !!n1.quoteSkippedAt);
  ok('报价字段未被伪造', n1.quoteTotal === '12000' && n1.quoteReceivable === '12000');
  ok('留痕写明跳过报价与派工对象', n1.audit.some(a => a.action === 'skip_quote' && /跳过报价直接派工给 刘晓/.test(a.note || '')));
  ok('在修后不再显示免报价派工按钮', T.afActionButtons('NW', n1).indexOf('skip_quote') < 0);

  group('4. 弹窗派工与待分类归类免报价');
  T.afOpenAction('NW', 'NW-000002', 'skip_quote');
  ok('保外列表动作打开专属派工弹窗', els.get('modalContent').innerHTML.indexOf('选择维修工程师') >= 0 && !!get('skip_quote_eng'));
  get('skip_quote_eng').value = '赵轩';
  get('skip_quote_note').value = '老客户免报价返修';
  T.confirmSkipQuote('NW', 'NW-000002');
  const n2 = T.APP.nonWarrantyOrders.find(o => o.id === 'NW-000002');
  ok('弹窗确认后同样进入在修并派工', n2.status === '在修' && n2.repairEngineer === '赵轩' && n2.quoteSkipped === true);
  ok('中台备注保留到保外单', /老客户免报价返修/.test(n2.remark || ''));

  T.ME = { name: '王鹏', role: 'DISPATCHER' };
  ok('调度对未分类单可见免报价派工入口', !!T.afCanSkipQuote());
  T.openClassifySkipQuoteDialog('U-000001');
  const classifyHtml = els.get('modalContent').innerHTML;
  ok('归类弹窗明确说明跳过报价', classifyHtml.indexOf('跳过报价') >= 0 && !!get('classify_skip_eng'));
  get('classify_skip_eng').value = '刘晓';
  get('classify_skip_note').value = '无需报价，直接上门';
  T.confirmClassifySkipQuote('U-000001');
  const moved = T.APP.nonWarrantyOrders.find(o => o.originalUnclassifiedId === 'U-000001');
  ok('未分类单已转入保外台账并清除原记录', !!moved && !T.APP.unclassifiedOrders.some(o => o.id === 'U-000001'));
  ok('归类后直接进入在修并指定工程师', moved && moved.status === '在修' && moved.repairEngineer === '刘晓');
  ok('归类与免报价派工两段留痕齐全', moved && moved.audit.some(a => a.action === 'classify' && /跳过报价/.test(a.note || '')) && moved.audit.some(a => a.action === 'skip_quote'));
  ok('保外单沿用流转模板版本', moved && moved.flowTemplateVersion === A.NW_FLOW.version);

  const code = report('category-skip-quote');
  process.exitCode = code ? 1 : 0;
})();
