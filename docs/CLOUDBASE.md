# CloudBase 轮询对战试验

腾讯云后端已部署到上海免费体验环境 `liyun-d3gdm8fpk85e52fcd`，使用文档数据库和 HTTP 云函数。Toy 正式版是否已切换以最新提交结果为准；原 Cloudflare 后端继续保留。

接口地址：`https://liyun-d3gdm8fpk85e52fcd-1320766771.ap-shanghai.app.tcloudbase.com/api/health`。
集合 `karuta_rooms` 使用 ADMINONLY 权限，函数 `karuta-api` 为 256 MB、3 秒，未开启超额付费。

## 本地运行

```powershell
npm ci
npm run dev:polling
```

打开 http://127.0.0.1:8788/，用两个独立浏览器窗口加入同一房间。此服务只使用内存模拟事务，重启后房间消失；云端使用 CloudBase 文档数据库事务，不使用实例内存存储房间。

```powershell
node --test tests/*.test.mjs
npm run build:cloudbase
```

函数产物：`output/cloudbase/karuta-api/`，包括 HTTP 服务 `server.js`、LF 换行的 `scf_bootstrap`、依赖清单以及备用事件入口 `index.main`。HTTP 服务监听平台要求的 9000 端口。

## 创建免费环境

1. 登录 https://tcb.cloud.tencent.com/dev ，按购买页的说明领取免费体验兑换码并创建环境。
2. 选择支持文档数据库的环境，数据库使用 **CloudBase 文档型数据库（NoSQL）**，不要选择 PostgreSQL。记录环境 ID 和地域。
3. 在数据库中创建集合 `karuta_rooms`。客户端权限设为不可读、不可写；只有服务端 SDK 访问。文档包含尚未揭晓的答案，不能开放客户端直接读取。
4. 将 `cloudbaserc.example.json` 复制为 `cloudbaserc.json`，替换 `envId`。免费版配置为 256 MB、3 秒；不启用预置并发、不升级付费套餐。
5. 构建工具会将 `public/audio/` 的音频一起放入函数包。HTTP 服务直接读本地音频，不依赖 Toy 音频源；`AUDIO_BASE_URL` 仅供备用事件入口使用。

## 部署与连接

```powershell
npm run build:cloudbase
npx --yes --package @cloudbase/cli tcb login
npx --yes --package @cloudbase/cli tcb fn deploy karuta-api --dir output/cloudbase/karuta-api --httpFn --runtime Nodejs20.19 --install-dependency true --region ap-shanghai --json
```

命令会读取本地 `cloudbaserc.json`。如果所在地域和 CLI 默认地域不同，按 CLI 帮助添加对应 `--region`。

在 CloudBase HTTP 网关检查 `/api` 路由指向 `karuta-api`，**开启路径透传**，让函数收到 `/api/rooms`，而不是 `/rooms`。接口使用本项目的匿名房间令牌，请按控制台配置允许外部 HTTP 访问；不要把腾讯云密钥写进前端。使用默认 HTTPS 域名先验证，网关 CORS 配置需允许 `https://www.bilibilitoy.com` 和 `https://www.bilibili.com`。

CLI 3.8.6 部署时传 `--path /api` 实测会建立事件函数路由（Type 1），导致 HTTP 函数网关不可用。因此函数部署与网关配置分开：网关必须为 HTTP 函数（Type 6）。已有正确路由时更新函数不要再传 `--path`。当前路由开启路径透传、关闭腾讯网关鉴权和安全域名检查，由函数内的来源白名单与房间令牌校验请求。默认测试域名直接在浏览器打开可能显示腾讯风险提示页，Toy 发起的接口请求已单独验证可用。

SDK 事务内 `doc.get().data` 是单个对象，事务外是数组；适配层分别处理，避免创建成功后查不到房间。

2026-10-12 线上验证：Toy 预览中两个独立 Chrome 会话成功加入、准备、播放歌曲、错牌扣分，并在刷新后手动重新加入保留身份。正确抢牌并发重复提交两次，分数只增加 1。该次并发操作总响应 337 ms；浏览器健康检查 71–133 ms，一次状态读取 220 ms。仅代表当前网络与少量样本，其他玩家显示结果还需等待轮询。音频已验证可解码为 60 秒音乐；跨域与两窗口控制台无错误。15 项自动测试通过。

CloudBase 版本已于 2026-10-12 经用户确认提交 Toy 审核，Toy ID `43135631874048`，提交返回状态 `auditing`。本次提交预览： https://www.bilibili.com/toy/preview/preview_wD08Gmid/index.html 。审核通过后正式入口仍为 https://www.bilibili.com/toy/karuta/index.html 。

在 `.env.toy.local` 中设置：

```dotenv
VITE_API_ORIGIN=https://YOUR-ENV-HTTP-DOMAIN
VITE_TRANSPORT=polling
VITE_POLL_INTERVAL_MS=1000
```

`VITE_API_ORIGIN` 只填 HTTPS origin，不填 `/api`。访问 `${VITE_API_ORIGIN}/api/health` 应得到 `{ "ok": true, "backend": "cloudbase-polling" }`。

然后运行 `npm run build:toy`，用 Toy CLI 上传 `dist-toy/` 更新预览。测试两人加入、准备、歌曲加载、抢牌、刷新重连以及组队；确认后再提交 Toy 审核。未配置 `VITE_TRANSPORT=polling` 时仍使用原 WebSocket 后端，普通 `npm run build` 保留 Cloudflare 构建方式。

## 通信与判定

- 对局默认每 1 秒轮询，等待/结算每 2 秒，隐藏页面每 10 秒；请求完成后才安排下一次，避免堆积。可将 `VITE_POLL_INTERVAL_MS` 改为 500 提升更新速度，但调用量会增加。
- 点击操作立即 POST，事务内检查回合、截止时间、玩家/队伍锁定和答案，然后提交状态；轮询只影响其他人看到结果的速度。
- 每个操作携带 UUID，最近 256 个操作按玩家去重，重试准备按钮不会反复切换，重试抢牌不会重复计分。
- 大部分轮询只读一次数据库；普通心跳最多每 30 秒落库。响应返回距离下一次心跳的剩余时间，客户端到期后在同一次轮询携带提示，直接进入事务，省掉预读；是否写入仍由服务端时间决定。主动操作顺带刷新心跳。旧前端缺少提示时仍走读取/事务回退，不影响加入或对战。
- 断线状态或回合期限到期时仍开事务。事务冲突由官方 SDK 重试，提交成功的状态是权威结果，不能保证不同网络下绝对公平。
- 服务端时间推进回合，不额外部署定时云函数。无人访问的房间不会后台推进，恢复访问时按期限更新。
- 前端按状态版本丢弃过期响应。心跳 90 秒未更新视为离线，保留现有 15 秒重连宽限。
- 每次连接携带独立 UUID；同一身份重新加入后，旧页面的查询和操作返回 409，停止自动重连。心跳过期返回 401，前端重新加入。退出也使用同一操作 ID 重试，响应丢失不会恢复已退出的席位。
- 新对局生成 `matchId`，新前端的抢答和 SKIP 同时检查对局与回合，防止重置后上一局的延迟操作计入新局。旧前端缺少 `matchId` 时暂时兼容。
- 对局音频保持随机临时 URL，函数先验证房间和回合有效性，再读取随包部署的音频，避免公开当前曲目 ID。60 秒立体声音频为 64 kbps MP3，约 480 KB；原先为 96 kbps、约 721 KB。省掉每轮从 Toy 回源下载，原前端也能通过同样的临时 URL 读取压缩音频。备用事件入口仍使用远程源，下载超时 1.8 秒。
- 房间逻辑有效期为最近活动后 24 小时，过期接口拒绝访问。真实环境已配置 `expireDate_ttl` 索引并验证自动删除；新版存储适配已部署，写入 BSON Date 日期字段，9 个旧房间已按原过期时间补齐字段。详见 [检查记录](REVIEW.md)。

## 免费额度与计费

核对日期：2026-10-12。官方[资源点价格文档](https://cloud.tencent.com/document/product/876/127357)说明免费体验环境提供 **3000 资源点/月**；单次可续期 6 个月，到期前 1 个月可手动续期，不自动续费。免费版固定 256 MB、3 秒超时，不支持加购资源包或开启按量付费。

官方公布的基础单价：云函数调用 13.3 点/万次、HTTP 网关 30 点/万次、文档数据库调用 200 点/万次；另计执行资源、数据库容量、流量等。函数出网流量为 800 点/GB。

以 8 人每秒查询一次、连续 1 小时为例，约 2.88 万轮询。只按每次一次函数、一次网关、一次数据库调用计算，约 **701 点/房间小时**；这不是总价，事务额外调用、执行时长、音乐流量等还会增加消耗。500 毫秒轮询约翻倍。因此 3000 点适合小规模功能试验，不能据此承诺长时间、多房间免费运行。真实用量和免费功能限制以新环境控制台为准。

参考：[Node.js HTTP 云函数](https://docs.cloudbase.net/cloud-function/quickstart/httpfunc/nodejs)、[路径透传](https://docs.cloudbase.net/service/path-passthrough)、[启动文件](https://docs.cloudbase.net/cloud-function/develop/scf-bootstrap)。官方文档可使用对应 `.md` 地址读取。

2026-10-12 本地代码检查：重连、连接接管、退出重试和音频恢复的变更及未处理项见 [检查记录](REVIEW.md)。此项记录不表示这些变更已经发布到云端。

后续经用户确认，新版云函数已部署并通过真实接口验证；Toy 前端提交状态 `auditing`，最新预览：https://www.bilibili.com/toy/preview/preview_xJHOG5LF/index.html 。包括连接接管、退出重试、matchId、TTL 日期写入、16 名观众上限和 axios 0.34.0 修复。28 项测试通过，正式入口保持原地址。

随后按用户要求，房间码改为随机四位数字，不兼容旧八位码。云函数已更新，29 项测试通过；Toy 最新提交状态 `auditing`，预览：https://www.bilibili.com/toy/preview/preview_qQ0IrJFr/index.html 。

## 2026-10-12 修复与用量查询

- 身份令牌保存在浏览器本地存储，关闭 Toy 后重新打开继续使用同一身份；退出等待服务端提交完成，连接建立过程使用序号阻止过期加入覆盖新连接。同 ID 的历史重复席位在恢复房间时去重。同名昵称仍允许不同玩家使用，不按昵称合并账号。独立 Chrome 中验证非房主退出重新加入及关闭标签页后重新打开，房主和访客均显示两人，未新增席位；原问题的具体操作尚未得到用户补充，因此不能断言所有触发方式已覆盖。
- 复制按钮改为复制 8 位房间码，支持 Toy iframe 内的点击复制，浏览器限制时弹出可手动复制的房间码。Chrome 实测复制后粘贴内容正确。
- 60 首音乐从 43,242,600 字节降至 28,829,220 字节，减少 33.3%，保留 60 秒、44.1 kHz、立体声。由于原始源文件当前不在项目中，本次从现有片段转码；原片段备份在 `output/audio-before-64k/`。文件名含内容哈希以避开旧缓存。
- 云端音频部署后两次下载均为 480,487 字节，实测约 1.74 秒，浏览器解码为 60 秒。17 项测试通过，覆盖非房主反复进出、并发加入、重复 ID 修复、音频失效校验。
- 此轮修复前 `tcb env usage` 返回计费周期 2026-10-12 至 2026-11-12，累计 22.42 / 3000 点（0.75%），其中云函数 5.09、内部 API 14.57、HTTP 网关 2.76。统计有延迟，包含全部部署/测试，不能归因于某一局；数据库等部分仍显示零，不能理解为这些请求免费。
- 修复版前端已于 2026-10-12 经用户确认提交 Toy 审核，状态 `auditing`。提交预览：https://www.bilibili.com/toy/preview/preview_dqhpFpfp/index.html 。云函数优化已生效，Toy 前端审核通过后更新原正式地址。
