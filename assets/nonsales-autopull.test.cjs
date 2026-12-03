/*
 * 非售后流程收敛 + 跨设备自动拉取回归：
 * ① 非售后保外单隐藏「客户确认报价」，只留「派工」；历史正常保外单报价流程不变；
 * ② 页面启动挂自动轮询，rev 变化才重渲染；弹窗打开时跳过；同 rev 不重复刷新。
 * 运行：node assets/nonsales-autopull.test.cjs
 */
const assert = require('assert');
const path = require('path');
const os = require('os');
const fs = require('fs');
const { loadPage, group, ok, report } = require('./page-harness.cjs');
const RELAY_DIR = process.env.NJ_RELAY_DIR ||
  'C:/Users/81797/WorkBuddy/2026-11-19-13-44-34/dingtalk-relay';
const SHARED = require(path.join(RELAY_DIR, 'shared-state.cjs'));

const seed = {
  station_mgmt_data: {
    warrantyOrders: [],
    nonWarrantyOrders: [
      {
        id: 'NW-26120160117-R4SH0077', signedCustomer: '现代工厂', plateNumber: '234242423',
        faultDesc: '非售后需求', status: '待客户确认', orderType: '非售后', repairEngineer: ''
      },
      {
        id: 'NW-NORMAL-001', signedCustomer: '普通客户', plateNumber: '京A00001',
        faultDesc: '保外维修', status: '待客户确认', orderType: '保外', repairEngineer: ''
      }
    ],
    unclassifiedOrders: [], warehouseLogs: [], engineers: ['杨国志', '刘晓'],
    reporters: ['王鹏'], idCounters: { wn: 0, nw: 2 }
  },
  af_identity: { name: '王鹏', role: 'ADMIN', at: '' },
  af_namebook: { extra: [], hidden: [] }
};

const HANDLES = {
  read: ['APP', 'ME'],
  write: ['ME'],
  fns: [
    'afActionButtons', 'afOpenAction', 'afFindNw', 'afCommit',
    'afAutoPull', 'afStartAutoPull', 'afPullSharedOnBoot', 'afAllOrders', 'showModal', 'closeModal'
  ]
};

(async () => {
  // ---------- 1. 非售后流程 ----------
  const base = loadPage('work-order/index.html', Object.assign({ storage: seed }, HANDLES));
  const T = base.T;
  ok('页面脚本跑通', !!T.APP && !!T.afActionButtons, base.runError ? String(base.runError) : '');

  group('1. 非售后单只派工、不报价');
  const nonSales = T.afFindNw('NW-26120160117-R4SH0077');
  const normal = T.afFindNw('NW-NORMAL-001');
  let html = T.afActionButtons('NW', nonSales);
  ok('非售后单不显示「客户确认报价」', html.indexOf('quote_confirm') < 0);
  ok('非售后单仍可派工', html.indexOf('skip_quote') >= 0);
  ok('非售后派工按钮文案为「派工」', html.indexOf('>派工<') >= 0 && html.indexOf('跳过报价直接派工') < 0);

  html = T.afActionButtons('NW', normal);
  ok('普通保外单仍有报价确认', html.indexOf('quote_confirm') >= 0);
  ok('普通保外单仍有跳过报价', html.indexOf('skip_quote') >= 0);

  group('2. 非售后派工能真正落库');
  T.afOpenAction('NW', 'NW-26120160117-R4SH0077', 'skip_quote');
  ok('派工弹窗正常打开', !!base.get('skip_quote_eng'));
  base.get('skip_quote_eng').value = '杨国志';
  T.afCommit('NW', 'NW-26120160117-R4SH0077', 'skip_quote', { engineer: '杨国志' });
  const moved = T.afFindNw('NW-26120160117-R4SH0077');
  ok('派工后进入在修', moved.status === '在修');
  ok('维修工程师已写入', moved.repairEngineer === '杨国志');
  ok('报价字段未伪造', !moved.quoteTotal);

  // ---------- 3. 自动拉取 ----------
  group('3. 跨设备自动拉取');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nj-autopull-'));
  const shared = SHARED.createStore(path.join(tmp, 'shared.json'));
  function relayFetch() {
    return async (url, init) => {
      if (String(url).indexOf('/state') < 0) return { ok: false, status: 404 };
      if (init.method === 'GET') {
        const s = shared.get();
        return { ok: true, status: 200, json: async () => ({
          ok: true, hasData: !!s.data, rev: s.rev, updatedAt: s.updatedAt,
          data: s.data ? { data: s.data } : null
        }) };
      }
      const body = JSON.parse(init.body);
      const r = shared.submit(body);
      return { ok: true, status: 200, json: async () => ({
        ok: true, rev: r.state.rev, updatedAt: r.state.updatedAt, data: r.state.data, persisted: true
      }) };
    };
  }

  // 设备 A：建单并推送
  const seedA = {
    station_mgmt_data: {
      warrantyOrders: [], nonWarrantyOrders: [], unclassifiedOrders: [], warehouseLogs: [],
      engineers: ['杨国志'], reporters: [], idCounters: { wn: 0, nw: 0 }
    },
    af_identity: { name: '王鹏', role: 'ADMIN', at: '' }
  };
  const devA = loadPage('work-order/index.html', Object.assign({ storage: seedA }, {
    read: ['APP'], fns: ['saveData', 'afPushShared'], fetch: relayFetch()
  }));
  devA.T.APP.warrantyOrders.push({
    id: 'WN-AUTO-001', customerName: '自动拉取测试客户', vehicleInfo: '123456789012',
    faultDesc: '设备A建单', status: '未派工', registerDate: '2026-12-03', engineer: ''
  });
  devA.T.saveData(devA.T.APP);
  const pushA = await devA.T.afPushShared();
  ok('设备A推送成功', pushA.ok === true, pushA.msg);

  // 设备 B：只启动拉取一次，随后 A 又改状态，B 靠自动拉取拿到
  const seedB = {
    station_mgmt_data: {
      warrantyOrders: [], nonWarrantyOrders: [], unclassifiedOrders: [], warehouseLogs: [],
      engineers: ['杨国志'], reporters: [], idCounters: { wn: 0, nw: 0 }
    },
    af_identity: { name: '杨国志', role: 'ADMIN', at: '' }
  };
  const devB = loadPage('work-order/index.html', Object.assign({ storage: seedB }, {
    read: ['APP'], fns: ['afPullSharedOnBoot', 'afAutoPull', 'afStartAutoPull', 'afAllOrders', 'showModal', 'closeModal'], fetch: relayFetch()
  }));
  const bootB = await devB.T.afPullSharedOnBoot();
  ok('设备B启动拉取到设备A的单', bootB.ok && devB.T.APP.warrantyOrders.some(o => o.id === 'WN-AUTO-001'));

  group('4. 自动拉取送到新状态');
  // 此时版本与启动时一致：无变化不应重渲染
  const noChange = await devB.T.afAutoPull();
  ok('没有新版本时不重复刷新', noChange.changed === false);
  const before = devB.T.APP.warrantyOrders.find(o => o.id === 'WN-AUTO-001');
  ok('自动拉取前设备B仍是旧状态', before && before.status === '未派工');

  // 设备 A 改状态并推送，服务端 rev 前进
  const targetA = devA.T.APP.warrantyOrders.find(o => o.id === 'WN-AUTO-001');
  targetA.status = '已接单';
  targetA.engineer = '杨国志';
  devA.T.saveData(devA.T.APP);
  const pushA2 = await devA.T.afPushShared();
  ok('设备A再次推送成功', pushA2.ok === true, pushA2.msg);

  const changed = await devB.T.afAutoPull();
  ok('自动拉取检测到变化', changed.ok === true && changed.changed === true, JSON.stringify(changed));
  const after = devB.T.APP.warrantyOrders.find(o => o.id === 'WN-AUTO-001');
  ok('设备B自动拿到新状态「已接单」', after && after.status === '已接单');
  ok('设备B自动拿到工程师', after && after.engineer === '杨国志');

  group('5. 弹窗打开时不打断编辑');
  devB.T.showModal('<div>editing</div>');
  const duringModal = await devB.T.afAutoPull();
  ok('弹窗打开时跳过自动拉取', duringModal.skipped === true);
  devB.T.closeModal();
  ok('关闭弹窗后可继续自动拉取', (await devB.T.afAutoPull()).ok === true);

  const failed = report('nonsales & autopull');
  process.exitCode = failed ? 1 : 0;
})().catch(e => { console.error(e); process.exitCode = 1; });
