/*
 * 配置基线快照导出器
 * 把工单系统里与 GSS 补录相关的全部参数、状态机、岗位门控、质检口径
 * 从真实页面代码中提取出来，生成可机器读取的 JSON 快照。
 * 系统更新后可用同一脚本再跑一次，做 diff 对照，确认「参数和流程环节没变」。
 */
const fs = require('fs');
const path = require('path');
const { loadPage } = require('./page-harness.cjs');
const vm = require('vm');
const RPT = require('./report-core.js');

const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = process.argv[2] || path.join(ROOT, '.gss-baseline');
const OUT = path.join(OUT_DIR, 'config-snapshot.json');

const H = loadPage('work-order/index.html', {
  root: ROOT,
  storage: {},
  read: ['GSS_EXPORT_DEFAULT_COLUMNS', 'GSS_EXPORT_REQUIRED', 'REPAIR_SUBSTATES', 'AFG', 'APP']
});
if (H.runError) throw H.runError;
const T = H.T;
const AFG = T.AFG;

function srcOf(fn) {
  const s = String(fn || '').replace(/\s+/g, ' ').trim();
  const i = s.indexOf('=>');
  return i >= 0 ? s.slice(i + 2).trim() : s;
}

const columns = T.GSS_EXPORT_DEFAULT_COLUMNS.map(c => ({
  key: c.key,
  label: c.label,
  header: c.header,
  sourceExpr: srcOf(c.get)
}));

function flow(name) {
  const f = AFG.flowOf(name);
  if (!f) return null;
  return {
    version: f.version,
    effectiveAt: f.effectiveAt,
    states: f.states,
    terminal: f.terminal,
    entry: f.entry,
    transitions: Object.keys(f.transitions).reduce((acc, st) => {
      acc[st] = f.transitions[st].map(t => {
        const o = { action: t.action, label: t.label, to: t.to };
        if (t.roles) o.roles = t.roles;
        if (t.stage) o.stage = t.stage;
        if (t.requiresReason) o.requiresReason = true;
        if (t.requiresEngineer) o.requiresEngineer = true;
        return o;
      });
      return acc;
    }, {})
  };
}

const readonlyRoles = Object.keys(AFG.ROLES).filter(r => AFG.isReadonly(r));

// LEGACY_STATUS 未挂在 AFG 上，直接从护栏源码提取对象字面量求值，避免手抄漂移。
function legacyStatus() {
  const src = fs.readFileSync(path.join(ROOT, 'assets/aftersales-guardrails.js'), 'utf8');
  const m = src.match(/var\s+LEGACY_STATUS\s*=\s*(\{[\s\S]*?\n\s*\});/);
  if (!m) return {};
  return vm.runInNewContext('(' + m[1] + ')', {});
}

const snapshot = {
  schema: 'ningservice-gss-baseline/1',
  generatedAt: new Date().toISOString(),
  source: {
    repo: 'herman-yan/ningservice-management-system',
    branch: 'main',
    page: 'work-order/index.html',
    guardrails: 'assets/aftersales-guardrails.js',
    guardrailsVersion: AFG.VERSION
  },
  gssSupplement: {
    storageKey: 'nj_gss_export_settings',
    columns: columns,
    required: T.GSS_EXPORT_REQUIRED,
    defaults: {
      provider: '宁家（北京）汽车服务有限公司',
      serviceMode: '上门服务',
      province: '', city: '', district: ''
    },
    candidateRule: {
      scope: 'pending = 已完工/竣工/报单且尚无 gssOrderNo；排除终止/取消/作废；all = 当前岗位可见全部工单',
      isolation: '统一走 afAllOrders()，技师硬隔离照旧生效'
    },
    addressRule: '详细地址中明写省/市/区县时自动提取，否则留空由人工补齐；默认省市可在字段映射里设置',
    dateFormat: 'YYYY/MM/DD',
    repairSubStates: T.REPAIR_SUBSTATES
  },
  flows: {
    WN: flow('WN'),
    NW: flow('NW'),
    OLDPART: flow('OLDPART')
  },
  roles: {
    definitions: AFG.ROLES,
    rolePages: AFG.ROLE_PAGES,
    readonlyRoles: readonlyRoles
  },
  qc: {
    templateVersion: AFG.QC_TEMPLATE_VERSION,
    items: AFG.QC_ITEMS,
    codes: AFG.QC_CODES,
    gates: AFG.QC_GATES
  },
  statusAliases: legacyStatus(),
  businessRules: {
    source: 'assets/report-core.js + 用户业务约定',
    reportVersion: RPT.VERSION,
    weekStartDow: RPT.WEEK_START_DOW,
    weekRange: '周日至周六',
    crossMonthWeek: '归入结束日所属自然月',
    settlement: '回款只计保外客户回款；保内由宁德结算，单列 wnPendingSettle',
    momComparison: '任一侧缺失或上期为 0 返回 null，显示「—」',
    kpiCount: RPT.KPI_ROWS.length,
    kpiRows: RPT.KPI_ROWS.map(r => ({ key: r.key, label: r.label })),
    exportSections: 6
  }
};

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(snapshot, null, 2) + '\n', 'utf8');
console.log('baseline written:', OUT);
console.log('columns:', columns.length, '| flows:', ['WN','NW','OLDPART'].map(k => k + '=' + (snapshot.flows[k] || {}).version).join(' '));
