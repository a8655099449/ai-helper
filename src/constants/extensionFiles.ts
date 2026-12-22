export interface ExtensionFileMeta {
  filename: string;
  layer: string;
  summary: string;
  language: 'json' | 'javascript' | 'html' | 'css';
}

export const EXTENSION_ICON_FILENAMES: string[] = [
  'icon-16.png',
  'icon-32.png',
  'icon-48.png',
  'icon-128.png',
  'icon-inactive-16.png',
  'icon-inactive-32.png',
  'icon-inactive-48.png',
  'icon-inactive-128.png'
];

export const EXTENSION_FILES: ExtensionFileMeta[] = [
  {
    filename: 'manifest.json',
    layer: 'Manifest V3 配置',
    summary: '声明扩展高清图标、默认未激活态 action 图标、sidePanel / storage / tabs 权限及双世界注入。',
    language: 'json'
  },
  {
    filename: 'inject.js',
    layer: 'MAIN 主世界采集',
    summary: '零 chrome.* API 调用，无侵入劫持 fetch / XHR、SPA 路由与页面 document.title，截取 4 行业务栈。',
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
    layer: 'Service Worker 核心引擎',
    summary: '动态切换工具栏激活图标与异常红点数字角标，支持异常忽略与恢复、页面标题聚合及 session 持久化。',
    language: 'javascript'
  },
  {
    filename: 'sidepanel.html',
    layer: 'Side Panel 视图结构',
    summary: '人体工学单流巡检布局：全局健康横幅、页面标题+路由筛选器、异常告警/已忽略/接口汇总/请求流水四页签。',
    language: 'html'
  },
  {
    filename: 'sidepanel.css',
    layer: 'Side Panel 曜石黑样式',
    summary: '曜石黑高对比开发者工具样式表，强化业务页面标题定位栏、HTTP 方法着色与等宽数字对齐。',
    language: 'css'
  },
  {
    filename: 'sidepanel.js',
    layer: 'Side Panel 交互控制器',
    summary: '支持全站汇总与按页面标题筛选、单条忽略与取消忽略、一键复制全站未忽略异常 AI 修复诊断单。',
    language: 'javascript'
  }
];
