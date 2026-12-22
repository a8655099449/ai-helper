export interface ExtensionFileMeta {
  filename: string;
  layer: string;
  summary: string;
  language: 'json' | 'javascript' | 'html' | 'css';
}

export const EXTENSION_FILES: ExtensionFileMeta[] = [
  {
    filename: 'manifest.json',
    layer: 'Manifest V3 配置',
    summary: '声明 sidePanel / storage / tabs 权限，配置 MAIN 与 ISOLATED 双世界 document_start 注入。',
    language: 'json'
  },
  {
    filename: 'inject.js',
    layer: 'MAIN 主世界采集',
    summary: '零 chrome.* API 调用，无侵入劫持 fetch / XHR 与 SPA 路由，过滤静态噪音并截取 4 行业务调用栈。',
    language: 'javascript'
  },
  {
    filename: 'bridge.js',
    layer: 'ISOLATED 隔离世界桥接',
    summary: '监听 window.postMessage 专属标识，校验本地/内网默认策略与站点白名单后转发至 Service Worker。',
    language: 'javascript'
  },
  {
    filename: 'background.js',
    layer: 'Service Worker 检测内核',
    summary: '计算 fingerprint 与归一化 pattern，判定突发/累计重复（含疑似轮询）与 N+1 风暴，持久化至 storage.session。',
    language: 'javascript'
  },
  {
    filename: 'sidepanel.html',
    layer: 'Side Panel 视图结构',
    summary: '侧边栏原生语义化 HTML 结构：顶部站点控制栏、阈值折叠面板、路由列表、三视图榜单与诊断单预览。',
    language: 'html'
  },
  {
    filename: 'sidepanel.css',
    layer: 'Side Panel 深色样式',
    summary: '紧凑深色开发者工具风格样式表，采用等宽对齐数字（tabular-nums）与高对比度告警分级视觉。',
    language: 'css'
  },
  {
    filename: 'sidepanel.js',
    layer: 'Side Panel 交互与 AI 诊断单',
    summary: '实时同步当前标签页巡检结果，支持阈值热更新、样本调用栈展开及一键生成结构化 Markdown 修复诊断单。',
    language: 'javascript'
  }
];
