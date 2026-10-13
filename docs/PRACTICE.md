# 本地练习

双击项目根目录的 `start-practice.cmd`。首次需要 Node.js，缺少依赖时会运行 `npm ci`；随后构建并启动 `http://127.0.0.1:8790/`，自动打开独立 Chrome。保留命令窗口，按 Ctrl+C 停止。已有依赖时无需联网，也不需要腾讯云登录或 Python。

输入昵称，点击“进入练习”，选择 15 / 30 秒、12 / 18 / 30 张牌、随机起点及是否显示作品名，点击“开始练习”。规则、空牌曲、计分、揭晓和 TPZ 彩蛋复用线上版本；本地一人即可开局。曲库试听使用本地完整 40 秒片段。刷新或退出清除本次成绩。

本地服务仅提供静态文件，监听本机；判题、计时与状态全部在浏览器内存运行。不会创建云房间、轮询或下载云函数音频，不消耗 CloudBase credit。页面的 CSP 限制所有连接为本机同源。

开发命令：`npm run practice`。只构建：`npm run build:practice`（产物 `dist-practice/`）。只启动已有产物：`node scripts/serve_practice.mjs`。端口被占用时先关闭旧窗口，或设置 `KARUTA_PRACTICE_PORT`。

本功能位于独立 worktree / 分支 `practice/local-training`，不发布到 Toy，不改变主目录或线上环境。普通构建仍使用多人规则。

验证记录：34 项测试通过，练习与普通构建通过；独立 Chrome 单人进入、15 秒随机起点开局、实际音频解码约 40 秒并进入“正在播放”。浏览器资源请求全部来自 localhost，没有云端请求。CMD 启动流程也已执行验证。
