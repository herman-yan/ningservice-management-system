/*
 * GSS 补录表导出回归：按 GSS 详情页字段生成同名列、待补录筛选、必填校验、
 * 列头可配置、Excel 写出、岗位信息隔离、设置弹窗。
 * 运行：node assets/gss-export.test.cjs
 */
const { loadPage, group, ok, report } = require('./page-harness.cjs');

const HANDLES = {
  read: ['APP', 'ME'],
  write: ['ME'],
  fns: ['renderExport', 'gssBuildSheet', 'gssCandidates', 'gssColumns', 'gssHeader',
    'gssExportSettings', 'exportGssSupplement', 'showGssMapping', 'saveGssMapping']
};

const seedData = {
  warrantyOrders: [
    { id: 'WN-1', status: '已竣工', repairSource: '客户来电', orderType: '维修服务', engineer: '罗永豪',
      serviceAddress: '北京市大兴区亦庄', startDate: '2026-11-30T09:00', completeDate: '2026-11-30T12:00',
      plateNumber: '京A1', vehicleModel: '东风风图', contactPerson: '张三', contactPhone: '13800000001' },
    { id: 'WN-2', status: '已报单', gssOrderNo: 'RM03218502', engineer: '罗永豪', orderType: '维修服务' },
    { id: 'WN-3', status: '在修', engineer: '罗永豪', orderType: '维修服务' },
    { id: 'WN-4', status: '已终止', engineer: '罗永豪', orderType: '维修服务' }
  ],
  nonWarrantyOrders: [
    { id: 'NW-1', status: '已竣工', city: '北京市', engineer: '王鹏', serviceAddress: '北京市朝阳区建国路',
      completeDate: '2026-11-29', plateNumber: '京B1' }
  ],
  unclassifiedOrders: [],
  engineers: ['罗永豪', '王鹏'],
  warehouseLogs: [],
  idCounters: { wn: 4, nw: 1 }
};
const seed = { station_mgmt_data: seedData, af_identity: { name: '王鹏', role: 'DISPATCHER', at: '' } };

function makeXlsx() {
  const captured = {};
  return { captured, XLSX: {
    utils: {
      aoa_to_sheet(aoa) { captured.aoa = aoa; return { '!cols': [] }; },
      book_new() { return {}; },
      book_append_sheet(wb, ws, name) { captured.sheetName = name; }
    },
    writeFile(wb, name) { captured.fileName = name; }
  } };
}

(async () => {
  group('1. 导出入口与列定义');
  const base = loadPage('work-order/index.html', Object.assign({ storage: seed }, HANDLES));
  ok('页面脚本无错', !base.runError, base.runError && base.runError.message);
  const exportHtml = base.T.renderExport();
  ok('导出页有 GSS 补录卡片', exportHtml.indexOf('GSS 补录表') >= 0);
  ok('有待补录导出按钮', exportHtml.indexOf("exportGssSupplement('pending')") >= 0);
  ok('有全部导出按钮', exportHtml.indexOf("exportGssSupplement('all')") >= 0);
  ok('有列头设置入口', exportHtml.indexOf('showGssMapping()') >= 0);

  const cols = base.T.gssColumns();
  const headers = cols.map(c => c.header);
  ['工单号','工单来源','服务类型','服务方式','服务工程师','服务商','省份/州','城市','区/县',
   '详细地址','实际维修开始日期(手工填写)','实际维修完成日期(手工填写)','车牌号码','车型']
    .forEach((h, i) => ok('列头含 GSS 字段 ' + h, headers.indexOf(h) >= 0, '实际=' + headers.join('|')));
  ok('列头数量稳定', cols.length === 19, '实际=' + cols.length);

  group('2. 待补录筛选');
  const pending = base.T.gssCandidates('pending').map(x => x.o.id);
  ok('已完工且无 GSS 号的保内单入选', pending.indexOf('WN-1') >= 0);
  ok('已完工且无 GSS 号的保外单入选', pending.indexOf('NW-1') >= 0);
  ok('已有 GSS 单号的不入选', pending.indexOf('WN-2') < 0);
  ok('在修未完工的不入选', pending.indexOf('WN-3') < 0);
  ok('终止单不入选', pending.indexOf('WN-4') < 0);
  ok('全部范围含所有可见单', base.T.gssCandidates('all').length === 5);

  group('3. 字段映射与必填校验');
  const sheet = base.T.gssBuildSheet('pending');
  ok('导出两行', sheet.total === 2 && sheet.rows.length === 2, 'total=' + sheet.total);
  const byKey = {};
  cols.forEach((c, i) => { byKey[c.key] = i; });
  const r1 = sheet.rows[0];
  ok('内部号落到工单号列', r1[byKey.workOrderNo] === 'WN-1');
  ok('服务类型取工单类型', r1[byKey.serviceType] === '维修服务');
  ok('服务方式默认上门服务', r1[byKey.serviceMode] === '上门服务');
  ok('服务商默认宁家北京', r1[byKey.provider] === '宁家（北京）汽车服务有限公司');
  ok('实际维修开始日期转成 YYYY/MM/DD', r1[byKey.startDate] === '2026/11/30', r1[byKey.startDate]);
  ok('实际维修完成日期转成 YYYY/MM/DD', r1[byKey.completeDate] === '2026/11/30', r1[byKey.completeDate]);
  ok('详细地址取上门地址', r1[byKey.address] === '北京市大兴区亦庄');
  ok('联系人取客户联系人', r1[byKey.contact] === '张三');
  ok('车牌取车牌号', r1[byKey.plate] === '京A1');
  ok('车型取车辆型号', r1[byKey.vehicleModel] === '东风风图');
  const missing = {};
  sheet.missing.forEach(m => { missing[m.key] = m.count; });
  ok('服务类型有 1 条缺失', missing.serviceType === 1, JSON.stringify(missing));
  ok('省份/州有 2 条缺失', missing.province === 2);
  ok('城市自动从地址提取', r1[byKey.city] === '北京市', r1[byKey.city]);
  ok('区县自动从地址提取', r1[byKey.district] === '大兴区', r1[byKey.district]);
  ok('城市无缺失', missing.city === undefined, JSON.stringify(missing));
  ok('区/县无缺失', missing.district === undefined, JSON.stringify(missing));
  ok('详细地址无缺失', missing.address === undefined);
  ok('已有 GSS 号的列保留空值', sheet.rows.every(r => !r[byKey.gssOrderNo]));

  group('4. 列头可配置');
  const customStore = Object.assign({}, seed, {
    nj_gss_export_settings: {
      headers: { serviceType: '服务类型_模板列名', gssOrderNo: 'GSS单号' },
      provider: '测试服务商', serviceMode: '现场服务',
      province: '河北省', city: '石家庄市', district: '长安区'
    }
  });
  const custom = loadPage('work-order/index.html', Object.assign({ storage: customStore }, HANDLES));
  ok('自定义列头生效', custom.T.gssHeader('serviceType') === '服务类型_模板列名');
  ok('未配置的列保留默认列头', custom.T.gssHeader('city') === '城市');
  const cs = custom.T.gssBuildSheet('pending');
  const cCols = custom.T.gssColumns();
  const ci = {}; cCols.forEach((c, i) => { ci[c.key] = i; });
  ok('自定义服务商写入行', cs.rows.every(r => r[ci.provider] === '测试服务商'));
  ok('自定义服务方式写入行', cs.rows.every(r => r[ci.serviceMode] === '现场服务'));
  ok('默认省市写入无省市字段的单', cs.rows[0][ci.province] === '河北省' && cs.rows[0][ci.city] === '石家庄市' && cs.rows[0][ci.district] === '长安区');
  ok('工单自带城市优先于默认值', cs.rows[1][ci.city] === '北京市', cs.rows[1][ci.city]);
  ok('自定义列头进入表头', cs.headers.indexOf('服务类型_模板列名') >= 0);
  ok('缺失项用自定义列头提示', cs.missing.some(m => m.header === '服务类型_模板列名'));

  group('5. Excel 写出');
  const { captured, XLSX } = makeXlsx();
  const withX = loadPage('work-order/index.html', Object.assign({ storage: seed, XLSX: XLSX }, HANDLES));
  withX.T.exportGssSupplement('pending');
  ok('aoa 第一行是表头', Array.isArray(captured.aoa) && captured.aoa[0].length === 19);
  ok('aoa 行数 = 表头 + 2 单', captured.aoa.length === 3, '实际=' + captured.aoa.length);
  ok('工作表名 GSS补录', captured.sheetName === 'GSS补录');
  ok('文件名带 GSS补录表', /^GSS补录表_\d{4}-\d{2}-\d{2}\.xlsx$/.test(captured.fileName || ''), captured.fileName);
  ok('导出后有提示', (withX.get('uploadStatusBar').innerHTML || '').indexOf('已导出 2 条') >= 0);

  group('6. 岗位信息隔离');
  const techSeed = { station_mgmt_data: seedData, af_identity: { name: '罗永豪', role: 'TECHNICIAN', at: '' } };
  const tech = loadPage('work-order/index.html', Object.assign({ storage: techSeed, XLSX: makeXlsx().XLSX }, HANDLES));
  const techPending = tech.T.gssCandidates('pending').map(x => x.o.id);
  ok('技师只看到自己的已完工单', techPending.indexOf('WN-1') >= 0);
  ok('技师看不到他人工单', techPending.indexOf('NW-1') < 0);
  const techSheet = tech.T.gssBuildSheet('pending');
  ok('技师导出条数为 1', techSheet.total === 1, 'total=' + techSheet.total);

  group('7. 设置弹窗与保存');
  base.T.showGssMapping();
  ok('弹窗标题为字段映射', (base.get('modalContent').innerHTML || '').indexOf('GSS 补录字段映射') >= 0);
  ok('弹窗列出默认服务商', (base.get('modalContent').innerHTML || '').indexOf('gss_setting_provider') >= 0);
  ok('弹窗列出服务类型列', (base.get('modalContent').innerHTML || '').indexOf('gss_col_serviceType') >= 0);
  ok('弹窗列出默认省市', (base.get('modalContent').innerHTML || '').indexOf('gss_setting_province') >= 0);
  base.get('gss_col_serviceType').value = '服务类型_官方模板';
  base.get('gss_setting_provider').value = '宁家（北京）汽车服务有限公司';
  base.get('gss_setting_serviceMode').value = '上门服务';
  base.get('gss_setting_province').value = '北京市';
  base.get('gss_setting_city').value = '北京市';
  base.get('gss_setting_district').value = '大兴区';
  base.T.saveGssMapping();
  const saved = JSON.parse(base.store.nj_gss_export_settings || '{}');
  ok('保存后列头写入存储', saved.headers && saved.headers.serviceType === '服务类型_官方模板', JSON.stringify(saved));
  ok('保存后服务商写入存储', saved.provider === '宁家（北京）汽车服务有限公司');
  ok('保存后默认省市写入存储', saved.province === '北京市' && saved.city === '北京市' && saved.district === '大兴区');
  ok('保存后列头立即生效', base.T.gssHeader('serviceType') === '服务类型_官方模板');

  report();
})().catch(e => { console.error(e); process.exit(1); });
