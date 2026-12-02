/*
 * 操作列分层展示回归：
 * ① 状态机前进动作外露，最多 2 个；终止/驳回与辅助动作收进「更多」；
 * ② 菜单内仍保留 afOpenAction 与按钮文案，既有流程与测试口径不变；
 * ③ 无前进动作时提升首个辅助动作，避免整行只剩「更多」；
 * ④ 只读岗位、终态、待归类单按钮、技师隔离不受影响。
 */
const { loadPage, group, ok, report } = require('./page-harness.cjs');

const seed = {
  station_mgmt_data: {
    warrantyOrders: [
      { id: 'WN-A1', status: '未派工', customerName: '甲' },
      { id: 'WN-A2', status: '已接单', customerName: '乙', engineer: '刘珍' },
      { id: 'WN-A3', status: '在修', customerName: '丙', engineer: '刘珍' },
      { id: 'WN-A4', status: '已竣工', customerName: '丁' },
      { id: 'WN-A5', status: '已结清', customerName: '戊' }
    ],
    nonWarrantyOrders: [],
    unclassifiedOrders: [{ id: 'U-1', status: '待归类', orderType: '待分类', customerName: '己' }],
    engineers: ['刘珍'], reporters: ['王鹏'], warehouseLogs: [], idCounters: { wn: 0, nw: 0, u: 1 }
  },
  af_identity: { name: '王鹏', role: 'ADMIN', at: '' }
};

function visible(html) {
  // 主按钮在 <span class="af-more-menu"> 之前，菜单项不算外露按钮
  const cut = html.indexOf('af-more-menu');
  return (cut >= 0 ? html.slice(0, cut) : html).match(/<button/g) || [];
}

(async () => {
  const H = loadPage('work-order/index.html', {
    storage: seed,
    read: ['APP', 'ME'],
    fns: ['afActionButtons', 'renderAllRows', 'afAllOrders']
  });
  const { T } = H;

  group('1. 未派工：派单外露，终止进菜单');
  let html = T.afActionButtons('WN', T.APP.warrantyOrders[0]);
  ok('派单为主按钮', html.indexOf('btn-primary') >= 0 && html.indexOf('>派单<') >= 0);
  ok('外露按钮不超过 2 个', visible(html).length <= 2, 'got ' + visible(html).length);
  ok('存在更多菜单', html.indexOf('af-more-wrap') >= 0 && html.indexOf('afToggleMore') >= 0);
  ok('终止工单收进菜单且保留动作', html.indexOf('af-menu-item danger') >= 0 && html.indexOf("'cancel')") >= 0);
  ok('终止不在外露区', visible(html).join('').indexOf('终止工单') < 0);

  group('2. 在修：主动作外露，辅助动作有序收拢');
  html = T.afActionButtons('WN', T.APP.warrantyOrders[2]);
  ok('申报竣工为主按钮', html.indexOf('>申报竣工(技师自检)<') >= 0);
  ok('外露按钮不超过 2 个', visible(html).length <= 2, 'got ' + visible(html).length);
  ok('工程师备注在等待之前', html.indexOf('工程师备注') < html.indexOf('>等待<'));
  ok('等待在申请协同之前', html.indexOf('>等待<') < html.indexOf('申请协同'));
  ok('辅助动作与终止都在菜单', ['工程师备注', '>等待<', '申请协同', '终止工单'].every(k => html.indexOf(k) >= 0));

  group('3. 终态与只读岗位');
  ok('已结清无操作按钮', T.afActionButtons('WN', T.APP.warrantyOrders[4]) === '');
  T.ME.role = 'AUDITOR';
  ok('监管员显示只读岗位', T.afActionButtons('WN', T.APP.warrantyOrders[0]).indexOf('只读岗位') >= 0);
  T.ME.role = 'ADMIN';

  group('4. 技师视角：不含越权动作');
  T.ME.role = 'TECHNICIAN'; T.ME.name = '刘珍';
  html = T.afActionButtons('WN', T.APP.warrantyOrders[2]);
  ok('技师无终止工单菜单项', html.indexOf('终止工单') < 0);
  ok('技师可见工程师备注/等待/申请协同', ['工程师备注', '>等待<', '申请协同'].every(k => html.indexOf(k) >= 0));
  T.ME.role = 'ADMIN'; T.ME.name = '王鹏';

  group('5. 待归类仍是单按钮');
  const rows = T.renderAllRows(T.afAllOrders().filter(x => x.kind === 'U'));
  ok('待归类只有一个指定类型按钮', (rows.match(/指定类型/g) || []).length === 1);
  ok('待归类不受更多菜单影响', rows.indexOf('af-more-wrap') < 0);

  const failed = report('action menu');
  process.exitCode = failed ? 1 : 0;
})().catch(e => { console.error(e); process.exitCode = 1; });
