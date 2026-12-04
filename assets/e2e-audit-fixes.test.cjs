/*
 * 2026-12-04 全站流程实测修复的回归网（配合真实浏览器 E2E）。
 * 运行：node assets/e2e-audit-fixes.test.cjs
 *
 * 覆盖三处修复 + 一处防回归：
 *  BUG-1 外网 SheetJS 同步脚本改为仓库内本地副本（消除外网不可达时整页阻塞）
 *  BUG-2 新建未分类单补 orderType=待分类
 *  BUG-3 未分类/保外单客户名由纯 select 改为可输入 input+datalist（新客户可建单）
 *  REG   归类删除必须写独立墓碑键 af_deleted_ids，防自动拉取复活
 */
const fs = require('fs');
const path = require('path');
const { loadPage, ok, report } = require('./page-harness.cjs');

const ROOT = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const idx = read('work-order/index.html');

// ---------- 静态结构 ----------
ok('客户组件支持自定义 input id', /function customerInputHtml\(selected, listId, inputId\)/.test(idx));
ok('客户组件输出使用 inputId', /id="\$\{inp\}" list="\$\{id\}"/.test(idx));
ok('未分类单客户名是可输入 input', idx.indexOf("customerInputHtml('', 'uCustomerList', 'f_u_customerName')") >= 0 && !/<select[^>]*id="f_u_customerName"/.test(idx));
ok('保外单签约客户是可输入 input', idx.indexOf("customerInputHtml(o?.signedCustomer, 'nwCustomerList', 'f_nw_signedCustomer')") >= 0 && !/<select[^>]*id="f_nw_signedCustomer"/.test(idx));
ok('新建未分类单补 orderType=待分类', /data\.category = '未分类';\r?\n\s*data\.orderType = '待分类';/.test(idx));
ok('删除墓碑使用独立键 af_deleted_ids', /const AF_DELETED_KEY = 'af_deleted_ids'/.test(idx));

['work-order/index.html', 'work-order/report-center.html', 'work-order/kanban.html', 'sales-system/index.html']
  .forEach(rel => ok(rel + ' 不再引用 cdn.sheetjs.com', read(rel).indexOf('cdn.sheetjs.com') < 0));
ok('project-board 的 xlsx 改本地副本', read('project-board/index.html').indexOf('cdn.jsdelivr.net/npm/xlsx') < 0);
ok('本地 SheetJS 文件存在', fs.existsSync(path.join(ROOT, 'contract-tracker/xlsx.full.min.js')));
['work-order/index.html', 'work-order/report-center.html', 'work-order/kanban.html', 'sales-system/index.html', 'project-board/index.html']
  .forEach(rel => ok(rel + ' 指向本地 SheetJS', read(rel).indexOf('../contract-tracker/xlsx.full.min.js') >= 0));

// ---------- 行为回归 ----------
const H = loadPage('work-order/index.html', {
  storage: {
    station_mgmt_data: {
      dataVersion: 'kz-20261119-v1',
      warrantyOrders: [], nonWarrantyOrders: [], unclassifiedOrders: [],
      engineers: ['刘珍', '杨国志'], reporters: ['王鹏', '赵轩'],
      warehouseLogs: [], idCounters: { wn: 0, nw: 0, u: 2, wh: 0 }
    }
  },
  read: ['APP'],
  fns: ['saveUnclassified', 'openWarrantyForm', 'saveUnclassifiedFull', 'classifyUnclassified', 'afMarkOrderClassified']
});
ok('页面脚本无运行异常', !H.runError, H.runError && H.runError.message);

H.setInput('f_u_customerName', '回归新客户');
H.setInput('f_u_faultDesc', '待判定故障');
H.setInput('f_u_vehicleInfo', '京C11111');
H.setInput('f_u_note', '');
H.T.saveUnclassified();
const u = H.T.APP.unclassifiedOrders[H.T.APP.unclassifiedOrders.length - 1];
ok('新建待分类单进入未分类台账', !!u && u.customerName === '回归新客户');
ok('新建待分类单 orderType=待分类', !!u && u.orderType === '待分类');
ok('新建待分类单 status=待归类', !!u && u.status === '待归类');
ok('新建待分类单 category=未分类', !!u && u.category === '未分类');

// 编辑改「非售后」→ 自动归类 + 墓碑 + 幂等
H.setInput('f_wn_customerName', '回归新客户');
H.setInput('f_wn_faultDesc', '待判定故障');
H.setInput('f_wn_repairType', '乘用车');
H.setInput('f_wn_engineer', '杨国志');
H.setInput('f_wn_orderType', '非售后');
H.setInput('f_wn_orderType_picked', '非售后');
H.T.saveUnclassifiedFull(u.id);
const nw = H.T.APP.nonWarrantyOrders[H.T.APP.nonWarrantyOrders.length - 1];
ok('编辑选非售后自动生成保外单', !!nw && nw.orderType === '非售后');
ok('归类产物状态为在修（已派工程师）', !!nw && nw.status === '在修');
ok('工程师随单带入', !!nw && nw.engineer === '杨国志');
ok('归类产物写 classifiedFrom 幂等键', !!nw && nw.classifiedFrom === u.id);
ok('旧待分类单已从台账移除', !H.T.APP.unclassifiedOrders.some(x => x.id === u.id));
let tombs = {};
try { tombs = JSON.parse(H.store['af_deleted_ids'] || '{}') || {}; } catch (e) {}
ok('删除墓碑写入独立键 af_deleted_ids', Object.prototype.hasOwnProperty.call(tombs, u.id));
ok('无外网同步脚本残留（工单 4 页）',
  ['work-order/index.html', 'work-order/report-center.html', 'work-order/kanban.html', 'work-order/dashboard.html']
    .every(rel => !/<script[^>]+src="https?:\/\//.test(read(rel))));

const fail = report('全站实测修复回归');
process.exit(fail ? 1 : 0);
