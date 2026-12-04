/*
 * 「编辑工单信息选非售后，主页状态仍待分类」回归。
 * 根因：云端 /state 按 id 合并只认新增/更新、不传播删除，15 秒自动拉取把旧 U 单拉回本机。
 * 验证：① 归类后本机与推送报文都不再有 U 单；② force 整包覆盖公共副本；
 *       ③ 墓碑拦截旧副本复活；④ 重复归类幂等；⑤ 非售后跳过报价直接进在修。
 * 运行：node assets/unclassified-classify-sync.test.cjs
 */
const { loadPage, group, ok, report } = require('./page-harness.cjs');

const HANDLES = {
  read: ['APP', 'ME'],
  write: ['ME'],
  fns: [
    'openWarrantyForm', 'saveUnclassifiedFull', 'classifyUnclassified',
    'afMarkOrderClassified', 'afPushShared', 'afAllOrders', 'renderAllRows',
    'showModal', 'closeModal', 'openOrderDetail'
  ]
};

function makeFetch(log) {
  return async (url, init) => {
    const method = (init && init.method) || 'GET';
    let body = null;
    try { body = init && init.body ? JSON.parse(init.body) : null; } catch (e) { body = null; }
    if (method === 'POST') log.push({ url, body });
    return {
      ok: true, status: 200,
      json: async () => ({ ok: true, rev: 42, updatedAt: '', hasData: false, data: null, persisted: true })
    };
  };
}

function seed() {
  return {
    station_mgmt_data: {
      warrantyOrders: [],
      nonWarrantyOrders: [],
      unclassifiedOrders: [{
        id: 'U-000001', registerDate: '2026-12-04', customerName: 'EU5--怡海花园',
        vehicleInfo: 'EU5-电池管理费超', faultDesc: '123', contact: '123',
        status: '待归类', orderType: '待分类', repairType: '乘用车',
        engineer: '杨国志'
      }],
      engineers: ['杨国志', '刘晓', '赵轩'], reporters: [], warehouseLogs: [],
      idCounters: { wn: 0, nw: 0, u: 1 }
    },
    af_identity: { name: '王鹏', role: 'ADMIN', at: '' }
  };
}

function open(log, data) {
  const h = loadPage('work-order/index.html', Object.assign({ storage: data || seed(), fetch: makeFetch(log) }, HANDLES));
  ok('页面脚本无运行错误', !h.runError, h.runError ? String(h.runError) : '');
  h.T.ME = { name: '王鹏', role: 'ADMIN' };
  return h;
}

function fillEdit(h, orderType, engineer) {
  h.T.openWarrantyForm('U-000001', 'U');
  h.setInput('f_wn_customerName', 'EU5--怡海花园');
  h.setInput('f_wn_faultDesc', '123');
  h.setInput('f_wn_engineer', engineer);
  h.setInput('f_wn_orderType', orderType);
  h.T.saveUnclassifiedFull('U-000001');
}

(async () => {
  const log = [];
  const h = open(log);

  group('1. 编辑工单信息选「非售后」保存后不再是待分类');
  fillEdit(h, '非售后', '杨国志');
  ok('待分类台账已移除 U-000001', !h.T.APP.unclassifiedOrders.some(o => o.id === 'U-000001'));
  const nw = h.T.APP.nonWarrantyOrders.find(o => o.classifiedFrom === 'U-000001');
  ok('生成保外台账工单', !!nw);
  ok('工单类型保留「非售后」', !!(nw && nw.orderType === '非售后'));
  ok('总览不再出现「待分类」', h.T.renderAllRows(h.T.afAllOrders()).indexOf('待分类') < 0);
  ok('非售后已派工程师直接进在修（跳过保外报价）', !!(nw && nw.status === '在修'));
  ok('归类留痕写明随单工程师与非售后口径', !!(nw && nw.audit.some(a => a.action === 'classify' && /非售后/.test(a.note || '') && /杨国志/.test(a.note || ''))));

  group('2. 删除立即整包覆盖公共副本');
  const posts = log.filter(x => x.body && x.body.data && x.body.data.station_mgmt_data);
  const forcePost = posts.find(x => x.body.force === true);
  ok('归类触发 force 整包推送', !!forcePost);
  const sent = forcePost && forcePost.body.data.station_mgmt_data;
  ok('推送报文不含已归类 U-000001', !!sent && !sent.unclassifiedOrders.some(o => o.id === 'U-000001'));
  ok('推送报文含新保外单', !!sent && sent.nonWarrantyOrders.some(o => o.orderType === '非售后'));
  const tombs = JSON.parse(h.store['af_deleted_ids'] || '{}');
  ok('本机写入删除墓碑 U-000001', !!tombs['U-000001']);

  group('3. 旧公共副本复活被墓碑拦截');
  const S = h.ctx.SHARED_STORE;
  S.applyToLocal(h.sandbox.localStorage, {
    station_mgmt_data: {
      warrantyOrders: [],
      nonWarrantyOrders: [{ id: 'NW-OLD', orderType: '非售后', status: '在修' }],
      unclassifiedOrders: [{ id: 'U-000001', orderType: '待分类', status: '待归类' }],
      warehouseLogs: [], engineers: [], reporters: [], idCounters: {}
    },
    nj_accounts: [], af_namebook: { extra: [], hidden: [] }
  });
  const back = JSON.parse(h.store['station_mgmt_data']);
  ok('拉取旧副本后 U-000001 未复活', !back.unclassifiedOrders.some(o => o.id === 'U-000001'));
  ok('其它待分类单不受墓碑影响', S.stripDeleted({ unclassifiedOrders: [{ id: 'U-000002' }] }, { 'U-000001': 'x' }).unclassifiedOrders.length === 1);

  group('4. 旧副本复活后重复归类幂等');
  const log2 = [];
  const data2 = seed();
  data2.station_mgmt_data.nonWarrantyOrders = [{
    id: 'NW-261204152227-R4SH0132', orderType: '非售后', status: '待客户确认',
    customerName: 'EU5--怡海花园', originalUnclassifiedId: 'U-000001', classifiedFrom: 'U-000001'
  }];
  const h2 = open(log2, data2);
  h2.T.classifyUnclassified('U-000001', 'NW');
  ok('保外台账仍只有 1 条，不再生成重复单', h2.T.APP.nonWarrantyOrders.length === 1);
  ok('待分类台账已清空', h2.T.APP.unclassifiedOrders.length === 0);
  ok('仍写墓碑并 force 推送清理服务端',
    !!JSON.parse(h2.store['af_deleted_ids'] || '{}')['U-000001'] &&
    log2.some(x => x.body && x.body.data && x.body.force === true));

  group('5. 非售后未指派工程师时不强行进在修');
  const log3 = [];
  const data3 = seed();
  data3.station_mgmt_data.unclassifiedOrders[0].engineer = '';
  const h3 = open(log3, data3);
  fillEdit(h3, '非售后', '');
  const nw3 = h3.T.APP.nonWarrantyOrders.find(o => o.classifiedFrom === 'U-000001');
  ok('无工程师时保留待客户确认（可点跳过报价派工）', !!(nw3 && nw3.status === '待客户确认'));

  process.exit(report('unclassified classify sync') ? 1 : 0);
})();
