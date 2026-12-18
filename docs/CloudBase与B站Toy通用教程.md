# 用 B站 Toy 托管前端，用腾讯云 CloudBase 承载后端

一份面向小型 Web 应用的部署与运行教程。

本文来自静态前端、房间制多人游戏、浏览器本地练习模式的实际开发经验，示例已抽象为通用应用，不依赖某个项目的源码、账号或数据。命令以 Windows PowerShell 为例。

整理日期：2026-10-15。实践使用过 CloudBase CLI 3.8.6、Toy CLI 0.6.2、`@cloudbase/node-sdk` 3.18.3。平台界面、套餐、运行时和 CLI 参数会变化，执行前应核对当前帮助与官方文档。本文不承诺固定免费额度、审核时效或全国网络质量。

## 1. 这套架构能做什么

Toy 提供 HTML、CSS、JavaScript 和图片、音频等静态资源的访问入口；CloudBase 提供 HTTP 接口、云函数和持久化数据库。用户打开 Toy 页面后，浏览器直接调用 CloudBase 接口，B站不代为运行后端。

```mermaid
flowchart LR
    U[用户浏览器] -->|下载页面和公开资源| T[B站 Toy 静态托管]
    U -->|HTTPS：查询与提交| G[CloudBase HTTP 访问服务]
    G --> F[HTTP 云函数]
    F --> D[CloudBase 文档数据库]
    U --> L[本地练习：内存与 localStorage]
```

适合：答题、轻量房间游戏、回合制互动、工具、练习应用。多人互动可以用“主动提交操作 + 定时查询状态”实现。

需要持续低延迟位置同步的动作游戏，不宜直接套用本文的轮询方案。国内平台组合也仍需实测用户所在网络，不能等同于所有地区始终稳定。

### 职责分配

| 部分 | 放什么 | 不应承担什么 |
| --- | --- | --- |
| Toy | 页面、前端代码、公开素材 | 密钥、可信裁判、数据库管理权限 |
| 云函数 | 身份校验、业务规则、状态更新、受控资源接口 | 仅靠进程内存永久保存房间 |
| 数据库 | 房间、成员、版本、有效期等权威状态 | 无限制保存轮询产生的日志 |
| 浏览器本地 | 练习进度、界面偏好、本地模拟 | 多人对局的权威判定 |

## 2. 开通环境与选择数据库

在腾讯云 CloudBase 控制台创建环境，记录环境 ID 和地域。示例使用上海 `ap-shanghai`，实际部署命令必须与环境地域一致。

本文的多人状态方案采用 **CloudBase 文档型云数据库 + 服务端 Node SDK**。如果控制台同时提供 PostgreSQL 与云数据库，应根据代码所用的数据接口选择：

| 选择 | 适合情况 |
| --- | --- |
| 文档型云数据库 | JSON 状态、房间文档、使用 CloudBase 数据库 SDK 与事务 |
| PostgreSQL | 关系数据、SQL、已有 PostgreSQL/Supabase 技术栈 |

两者都能开发应用，但 SDK、事务与权限设计不同。不要选择 PostgreSQL 后照抄文档数据库示例。

本方案由云函数访问数据库。前端不持有数据库管理员密钥，数据库也不必开放任意浏览器读写。运行在 CloudBase 的函数优先使用运行时身份访问本环境资源，避免把长期密钥写进部署包。

套餐额度、余额和限流是三个不同概念。充值不代表每一层限流自动升高；免费体验额度也不能当作永久不变的服务承诺。

## 3. 先部署一个最小 HTTP 接口

先把“Toy 页面能调用 CloudBase”跑通，再接数据库和业务。以下示例无需安装后端依赖。

### 3.1 文件结构

```text
my-web-app/
  cloudbaserc.json
  backend/
    app-api/
      package.json
      server.js
      scf_bootstrap
  frontend/
    index.html
```

`backend/app-api/package.json`：

```json
{
  "name": "app-api",
  "private": true,
  "type": "commonjs"
}
```

`backend/app-api/server.js`：

```js
const http = require('node:http');

const allowedOrigins = new Set((process.env.ALLOWED_ORIGINS ||
  'https://www.bilibili.com,https://www.bilibilitoy.com,http://localhost:8080')
  .split(',').map(value => value.trim()).filter(Boolean));

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 4096) {
      const error = new Error('body_too_large');
      error.status = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

http.createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Vary', 'Origin');
  const origin = req.headers.origin;
  if (origin && !allowedOrigins.has(origin)) {
    send(res, 403, { error: 'origin_not_allowed' });
    return;
  }
  if (origin) res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  try {
    const path = new URL(req.url, 'http://localhost').pathname;
    if (req.method === 'GET' && path === '/api/health') {
      send(res, 200, { ok: true });
      return;
    }
    if (req.method === 'POST' && path === '/api/echo') {
      const body = await readJson(req);
      if (!body || typeof body !== 'object' || Array.isArray(body) ||
          typeof body.message !== 'string' || body.message.length > 100) {
        send(res, 400, { error: 'invalid_message' });
        return;
      }
      send(res, 200, { message: body.message, serverTime: Date.now() });
      return;
    }
    send(res, 404, { error: 'not_found' });
  } catch (error) {
    const status = error.status || (error instanceof SyntaxError ? 400 : 500);
    if (status === 500) console.error(error);
    if (!res.destroyed && !res.headersSent) {
      send(res, status, { error: status === 500 ? 'internal_error' : 'invalid_request' });
    }
  }
}).listen(9000, '0.0.0.0');
```

这是连通性示例，只有公开的健康检查和回显接口。接入真实业务后，必须另外验证身份、房间权限和操作参数。**CORS 不是身份认证**：非浏览器客户端可以不发送 Origin。

`scf_bootstrap` 内容如下，使用 LF 换行：

```bash
#!/bin/bash
exec /var/lang/node20/bin/node /var/user/server.js
```

这里的 Node 路径对应实践使用的 Nodejs20.19 运行时。更换运行时后核对其官方启动方式。HTTP 服务监听 `0.0.0.0:9000`。

Windows 可以在项目根目录用 Node 明确生成 LF 文件：

```powershell
node -e "require('node:fs').writeFileSync('backend/app-api/scf_bootstrap', '#!/bin/bash\nexec /var/lang/node20/bin/node /var/user/server.js\n')"
```

在 Linux 构建时给启动文件添加执行权限；Windows 打包部署时也应确认部署工具正确处理可执行权限。遇到启动失败，先看启动日志、换行与运行时路径。

### 3.2 环境配置与部署

根目录的 `cloudbaserc.json`：

```json
{
  "$schema": "https://static.cloudbase.net/cli/cloudbaserc.schema.json",
  "envId": "YOUR_ENV_ID",
  "functionRoot": "backend",
  "functions": [{
    "name": "app-api",
    "runtime": "Nodejs20.19",
    "timeout": 3,
    "memorySize": 256,
    "installDependency": false,
    "envVariables": {
      "ALLOWED_ORIGINS": "https://www.bilibili.com,https://www.bilibilitoy.com"
    }
  }]
}
```

3 秒、256 MB 是轻量接口的起点，不是通用最优值。大文件传输或较重计算需要另行评估。

安装 Node.js 后，在根目录执行：

```powershell
npx --yes --package @cloudbase/cli tcb login
npx --yes --package @cloudbase/cli tcb fn deploy --help
npx --yes --package @cloudbase/cli tcb fn deploy app-api --dir backend/app-api --httpFn --runtime Nodejs20.19 --install-dependency false --region ap-shanghai --json
```

登录需在浏览器授权，部署前将 `YOUR_ENV_ID` 替换为自己的环境 ID。示例首次部署不自动覆盖已有函数；如果同名函数存在，先确认目标再处理覆盖提示。团队应锁定验证过的 CLI 版本，避免每次使用最新版带来参数变化。

### 3.3 单独核对 HTTP 路由

在 CloudBase 控制台的 HTTP 访问服务中，将 `/api` 映射到 **HTTP 类型**的 `app-api` 函数，并启用路径透传，使函数能够收到 `/api/health` 和 `/api/echo`。

实践中曾出现：部署命令附带路径参数后，生成的网关映射关联了事件函数类型，导致 HTTP 函数虽然存在，访问仍不正确。因此建议将“创建 HTTP 函数”和“配置访问路由”分开核对，不把某个 CLI 参数视为配置成功的证明。

从控制台复制访问服务域名，测试：

```powershell
$apiOrigin = 'https://YOUR_HTTP_SERVICE_DOMAIN'
Invoke-RestMethod "$apiOrigin/api/health"
```

预期返回 `ok: true`。若网关另有鉴权配置，应与应用设计一致：公开回显示例需要允许访问；真实业务可以使用网关鉴权或应用层会话认证。不要为了跑通接口而开放数据库管理权限。

## 4. 写一个静态前端并接到 Toy

`frontend/index.html`：

```html
<!doctype html>
<html lang="zh-CN">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>接口连通测试</title>
<button id="test">测试连接</button>
<p id="result" role="status"></p>
<script>
  const API_ORIGIN = 'https://YOUR_HTTP_SERVICE_DOMAIN';
  const button = document.querySelector('#test');
  const result = document.querySelector('#result');
  button.addEventListener('click', async () => {
    button.disabled = true;
    result.textContent = '连接中…';
    try {
      const response = await fetch(`${API_ORIGIN}/api/echo`, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
        body: JSON.stringify({ message: '你好' }),
        signal: AbortSignal.timeout(8000)
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || data.message || `HTTP ${response.status}`);
      result.textContent = `${data.message}，连接成功`;
    } catch (error) {
      result.textContent = `连接失败：${error.message}`;
    } finally {
      button.disabled = false;
    }
  });
</script>
</html>
```

这里用 `text/plain` 发送 JSON 字符串，后端仍按 JSON 解析。在没有额外非简单请求头等条件时，可以避免常规 CORS 预检。若改为 `application/json`、增加自定义认证头，浏览器通常会先发送 OPTIONS；服务端仍应正确支持预检，不要为了省一次请求破坏认证设计。

现代浏览器支持 `AbortSignal.timeout`；需要兼容较旧设备时可用 `AbortController` 与定时器实现超时。

### 4.1 静态资源必须适应子路径

Toy 页面位于 `/toy/<slug>/`，预览也有独立子路径。静态资源应使用相对路径：

```html
<img src="./assets/example.webp" alt="示例">
```

使用 Vite 时配置：

```js
export default { base: './' };
```

上传构建产物目录，而不是含开发服务器的源码目录。不要让页面依赖 `localhost` 或 Node 服务。

前端应区分两类地址：静态素材相对于页面构建路径解析，API 使用明确的 CloudBase 绝对地址。不要用同一个路径拼接函数处理两者。路由可先使用 hash 路由；history 路由需要托管方支持相应回退，不能默认具备。

### 4.2 CORS 要看真正的请求来源

外层页面是 `www.bilibili.com`，不代表请求 Origin 一定来自这个域名。实践中 Toy 内容运行于 `www.bilibilitoy.com`，需要在浏览器 Network 面板查看实际请求头。

后端允许经过确认的来源，并返回 `Vary: Origin`。本地开发来源仅在开发配置中启用。预览地址通常只是路径不同，但仍应实测。不要把所有 CORS 失败都当作云函数异常：网关拒绝请求时，函数可能根本没有被执行。

### 4.3 发布分为上传、预览、提交和审核

根据 [Toy 官方发布指南](https://www.bilibili.com/toy/publish/guide)安装 Toy CLI，先查看当前参数：

```powershell
toy --help-json
toy create --help-json
toy update --help-json
toy login
```

首次创建使用 `toy create`，名称、slug、封面等参数按当前帮助填写。已有作品可先查询并上传更新：

```powershell
toy mylist --json
toy update YOUR_TOY_ID ./frontend --json
```

命令返回预览地址后，在手机和电脑实际检查页面、静态资源和 API 请求。确认这份内容后，再使用相同参数加 `--yes` 提交审核：

```powershell
toy update YOUR_TOY_ID ./frontend --json --yes
toy mylist --json
```

**上传成功只说明有预览；提交成功可能仍是 `auditing`；只有确认发布状态后才能说线上已更新。** 审核拒绝不一定是技术问题，通用拒绝状态也不提供足够信息推断原因。

保留原作品的 slug。正式地址以平台返回为准，不靠预览地址推导发布结果。

## 5. 接入文档数据库与多人状态

连通测试通过后，再给后端安装并锁定经过验证的 `@cloudbase/node-sdk` 版本、提交锁文件，在部署时启用依赖安装。不要把 SDK 的服务端凭据打进前端。

服务端初始化示意：

```js
const cloudbase = require('@cloudbase/node-sdk');
const app = cloudbase.init({ env: cloudbase.SYMBOL_CURRENT_ENV });
const db = app.database();
```

先在控制台建立集合，例如 `rooms`，配置客户端数据库权限和需要的索引。本文不要求浏览器直接操作数据库。

### 5.1 保持规则、存储和网络分离

推荐结构：

```text
domain/        纯业务规则：校验操作、计算下一个状态
server/        HTTP、会话校验、数据库事务
client/        UI、请求、轮询、资源加载
local/         浏览器本地存储适配器
```

让规则函数接收当前状态和操作，返回下一状态；不要在规则函数内部直接发 HTTP 或读数据库。这样线上多人模式与本地模拟可以复用规则，避免维护两份逐渐分叉的游戏逻辑。

云函数会扩缩容、冷启动、重启。同一房间的两次请求可能落到不同实例，进程内 Map 只能作为可丢失的缓存，数据库才是权威状态。

### 5.2 使用事务处理并发提交

成员加入、退出、抢答、开始下一轮等会竞争同一状态，应在事务中完成读取、校验与写回。流程是：

1. 验证会话身份、房间有效期与权限。
2. 检查操作携带的 `matchId`、`roundId` 和唯一 `actionId`。
3. 重复 `actionId` 返回已有结果，过期轮次拒绝执行。
4. 应用业务规则，更新状态版本并提交事务。

事务可能自动重试。回调内不要发送邮件、扣款或调用无法回滚的外部服务；随机结果也应设计成重试时不会意外变化。

一次写请求超时，客户端无法仅凭超时判断服务端是否提交成功。需要重试时，沿用原 `actionId`，不能每次生成新操作。

### 5.3 在存储边界处理 SDK 差异

实践所用 SDK 中，普通文档读取的 `data` 是数组，事务文档读取的 `data` 是对象。不要把一种返回形状直接套到另一种接口上；应按锁定版本的文档和实际结果验证，并在存储适配层统一处理。

数据库返回的 `_id` 是保留字段，写回业务数据前去掉。业务内部可以使用毫秒时间戳 `expiresAt`，持久化时另外转换为 `Date` 字段以配置 TTL 索引。

TTL 删除是异步清理，不能替代接口里的过期校验。过期房间即使还没被数据库删除，也必须拒绝继续使用。

### 5.4 成员身份和房主权限

稳定的成员 ID 与一次连接的 ID 应分开。重复进房应更新或替换同一成员记录，不能简单追加；旧页面的迟到退出请求也不能删除新连接。

房主身份、参赛者身份、观战者身份分别建模，才能支持“房主观战但仍管理设置和踢人”。踢人由服务端执行权限校验，不能只在 UI 隐藏按钮。

可以约定：会话过期返回 401、被踢返回 403、房间不存在返回 404、重复连接冲突返回 409。这些是应用自己的接口约定，不是 CloudBase 自动赋予的业务含义。

## 6. 轮询怎样既可用，又少消耗额度

### 6.1 操作立即提交，状态按需轮询

玩家点击后立即发送操作，不用等下次轮询。轮询主要影响别人何时看到结果；最终判定使用服务器时间与规则，不能信任客户端自行提交的“点击发生时间”。

以下是一组可调起点：

| 场景 | 示例轮询间隔 |
| --- | --- |
| 正在比赛的玩家 | 1 秒 |
| 大厅等待 | 2 秒 |
| 观战者 | 3 秒 |
| 页面隐藏 | 10 秒，切回时立即刷新 |

间隔增加约 ±10% 随机抖动，减轻所有客户端同时请求。采用“请求完成后再调度下一次”，避免慢请求叠加。重要状态切换后可以立即刷新。

音频下载或关键操作期间，可以短暂暂停重复查询，给网络让出空间；暂停必须有上限，并及时恢复，不能把实时状态冻结到下载成功为止。

客户端只接受更新的状态版本，防止较早发出的慢响应覆盖较新的结果。返回“状态未变化”能减少响应体和渲染，但请求已经发生，仍可能计入 HTTP、云函数与数据库用量。

### 6.2 合并心跳与减少数据库写入

把存活信息附在轮询和操作中，无需再发一套独立心跳。数据库心跳也不必每秒落盘，可以每 30 秒写一次，90 秒以上未活动再结合宽限期判断离线；这些只是示例，需要配合断网重连体验调整。

只在业务状态变化时写回完整房间，纯查询不更新版本。把数据库读写次数、函数耗时和请求量分别观测，避免只减少返回字节而误以为减少了调用次数。

### 6.3 先算请求量，再谈费用

粗略上界：

```text
每小时轮询次数 ≈ 在线人数 × 3600 ÷ 轮询间隔秒数
```

例如 8 名玩家每秒一次，8 名观战者每 3 秒一次：

```text
8 × 3600 / 1 + 8 × 3600 / 3 = 38,400 次/小时
```

该估算忽略了请求耗时、隐藏页面、暂停和玩家进出；顺序轮询的实际频率通常会更低，但操作提交和重试会额外产生请求。

CloudBase 的资源点消耗可能涉及：环境 API 调用、HTTP 调用、数据库操作、函数资源使用量（GBs）以及外网出流量等。函数内部调用数据库也可能产生相应计费项。应逐项对照账单口径，不能简单把所有计数相加再乘同一个价格。

计费监控可能按小时延迟更新，环境总用量还包含开发测试。不要把整小时的全部消耗归因于刚打的一局。单价与免费额度以当期账单和官方计费文档为准。

### 6.4 本地练习可以不调用云后端

本地模拟使用同一套规则引擎，状态放内存，进度放 localStorage，音频和图片从静态站加载。进入练习模式时不创建云端房间、不启动在线轮询，也不为了统计而悄悄发送每题请求。

这样可以让练习过程不产生 CloudBase 接口消耗。但 Toy 资源仍需下载，“没有云端 API 调用”不等于已经具备离线功能；离线缓存是另外一项设计。

## 7. 人多时的 429：逐层排查限流

先记录 HTTP 状态、错误码、完整错误消息、时间和请求路径。平台网关错误可能使用 `code/message`，与应用的 `error` 格式不同，客户端要兼容解析。

| 观察到的错误信息 | 优先核查 |
| --- | --- |
| `Environment ... exceeds rate limit` | 环境套餐与环境级限制 |
| `Resource ... exceeds rate limit` | 函数资源或 HTTP 路由限制 |
| `Client ... exceeds rate limit` | 单客户端、IP 等限制 |
| `EXCEED_RATELIMIT` / HTTP 429 | 结合具体消息继续定位 |

实践中出现过：云函数限流列表没有自定义记录，但 HTTP `/api` 路由仍配置了总 QPS 和单 IP QPS。因此“函数没有限流”不能证明整条链路没有限流。

### 有余量，不是只看平均值

每小时 24,000 次调用平均约 6.7 次/秒，仍可能在切换轮次、多人同时加载音频时形成数十甚至更高的瞬时峰值。

一次小规模应用实测峰值为 71 QPS，希望预留 5 倍余量，则至少约 355 QPS。若套餐允许 500 QPS，可以考虑把对应路由提高到 500，同时核对环境上限和其他限制。这是容量计算示例，不代表所有账号都有相同上限。

学校、公司、宿舍等共享出口下，多人可能表现为同一 IP。过低的单 IP 上限会误伤正常房间。可以结合登录身份、会话、单操作频率限制调整，必要时放宽 IP 限制；不能把取消所有保护作为默认做法。

调整后等待配置生效，再验证原来报错的请求。套餐允许的最大值、是否能独立调整、实际生效时间以当前控制台与文档为准。重试应退避并带随机抖动，不能收到 429 就立即无限重发。

## 8. 图片与音频：把加载当成独立问题处理

### 8.1 先区分失败类型

| 表现 | 排查方向 |
| --- | --- |
| 404 | 相对路径、构建产物、文件名大小写 |
| 403 | 身份、资源票据有效期、平台访问规则 |
| 429 | 网关或资源限流 |
| 5xx / 网络中断 | 有限重试、超时、后端日志 |
| 自动播放被拒绝 | 用户手势解锁音频 |
| 能下载但不能播放 | 编码格式、解码错误、浏览器兼容性 |

自动播放限制不能靠网络重试解决。应在用户点击“进入”或“开始”时完成音频解锁，再处理下载与播放时序。

### 8.2 有限重试与过期取消

对网络异常、408、429、部分临时 5xx，可以设置最多 3 次尝试，重试间隔例如 700 ms、1400 ms，再加随机抖动，并设置整体截止时间。若响应提供 `Retry-After`，应结合截止时间遵守。

轮次改变或离开房间时取消旧下载，防止旧音频迟到后覆盖当前轮。音频晚到时，按服务器时间线定位到应播放的位置；HTTP 下载成功也要等待媒体可播放，不能只检查响应状态。

不要无差别重试 401、403、404，更不要在没有幂等设计时自动重复提交有副作用的请求。

### 8.3 公开素材与比赛隐藏素材分开

练习音频可以直接使用 Toy 静态地址。比赛如果需要隐藏答案，不应把完整播放顺序、曲目 ID 或答案文件路径提前发送给所有人。

可由服务端签发短期不透明资源地址，并校验房间、当前轮次和有效期。仅凭链接即可访问的资源票据本质上是 bearer capability：拿到链接者可能转发访问；它不等于 DRM，也不能阻止已经收到音频的用户保存内容。

小规模短音频可以随函数部署，避免每次临时回源下载，但这会增加包体并受部署、冷启动和函数资源约束。更大的媒体库应考虑对象存储或 CDN 配合受控链接。经云函数转发音频仍会消耗函数资源和出流量，不是免费加速。

### 8.4 先裁剪，再选码率

若最长播放 30 秒，随机起播偏移最多 10 秒，则源片段至少要覆盖 40 秒，而不是只保留 30 秒。可用 ffmpeg 转换一份试听：

```powershell
ffmpeg -i input.mp3 -t 40 -vn -ar 44100 -ac 2 -c:a libmp3lame -b:a 64k output.mp3
```

40 秒的 64 kbps 音频约 320 KB，48 kbps 约 240 KB（不含少量容器开销）。降低码率后要实际试听，避免破坏辨识体验；音量标准化和格式兼容同样值得检查。

169 段 40 秒、48 kbps 的音频约 40.6 MB，加上页面和图片可能接近 47 MB。这只是素材预算示例，**不是 Toy 的固定上传上限**。资源使用需具备相应权利，并遵守平台规则。

## 9. 上线前怎样验证

不要只拿首页能打开作为验收，也不要用无限重试的脚本制造“看起来成功”的结果。

建议分三步：

1. **连通性**：CloudBase 健康检查、Toy 真实 Origin、预览子路径、手机播放、复制操作的成功与失败反馈。
2. **业务正确性**：重复加入、快速退出重进、双标签页、断线重连、房主观战、踢人、重复操作、旧轮次请求与房间过期。
3. **小规模容量**：使用与真实前端相同的轮询器、重试和音频下载逻辑，测试目标玩家数与观战数，记录 429、失败率、资源加载耗时及费用增量。

实践中，8 名玩家和 8 名观战者同时运行，连续两组测试共完成 96 次音频下载且全部成功。这能说明当时版本在该测试环境下通过，不能据此承诺全国网络或未来所有场次零失败。

日志应保留请求 ID、错误类型、耗时和必要的业务版本信息，避免记录会话令牌。先确认环境已开通相应日志服务；若日志主题未创建，CLI 可能返回 `TopicNotExist`，这与函数没有执行是两回事。日志保留与查询本身也可能计费。

界面方面，不要为强行一屏显示而缩小核心图片。可以删掉重复说明、用卡片自身展示正误、让弹出设置不挤动页面；信息密集时允许合理滚动，比牺牲辨识体验更好。

## 10. 更新与回滚

前后端分开发布，无法假设所有用户同步刷新。接口变更先做向后兼容，再发前端；破坏性变更使用版本化接口或明确提示客户端升级。

保留每次前端构建包、对应后端版本、配置摘要和依赖锁文件。静态资源使用内容哈希，避免旧缓存与新代码混用；API 和含票据的私人资源应使用恰当的禁止缓存策略。

前端回退不代表数据库状态自动回退。改状态结构时应考虑旧客户端和正在进行的房间，不能只恢复一份 HTML 就认为整个系统恢复。

不要提交真实密钥、会话令牌和本地登录文件。环境 ID、API 域名通常是公开配置；`VITE_*` 等前端环境变量会进入浏览器构建产物，绝不能用于保存秘密。

## 11. 常见问题速查

| 问题 | 先检查 |
| --- | --- |
| 本地正常，Toy 白屏 | 是否上传构建产物、是否仍引用根路径或 localhost |
| 能访问健康检查，浏览器调用失败 | 实际 Origin、OPTIONS、网关返回的 CORS 头 |
| 函数存在，API 却 404 | HTTP 函数类型、路径映射、是否启用路径透传 |
| 少数人正常，人多突然失败 | QPS 峰值、单 IP 上限、同时加载音频的请求突发 |
| 已充值但还限流 | 套餐、环境、路由、客户端限制是否分别调整 |
| 多次进房出现重复成员 | 稳定成员 ID、连接 ID、事务合并与迟到退出处理 |
| 轮询优化后费用仍高 | 是否仍每次读写数据库、是否有独立心跳或隐藏页轮询 |
| 练习模式也有云端消耗 | 是否仍初始化线上会话、轮询或逐题上报 |
| 上传成功但线上没有修复 | 是预览、审核中、拒绝，还是已发布 |

## 12. 官方参考

- [Toy 发布指南](https://www.bilibili.com/toy/publish/guide)
- [CloudBase：Node.js HTTP 云函数](https://docs.cloudbase.net/cloud-function/quickstart/httpfunc/nodejs)
- [CloudBase：路径透传](https://docs.cloudbase.net/service/path-passthrough)
- [CloudBase：scf_bootstrap 启动文件](https://docs.cloudbase.net/cloud-function/develop/scf-bootstrap)
- [CloudBase：限流介绍](https://docs.cloudbase.net/envconfig/ratelimit/intro)
- [CloudBase：QPS 控制](https://docs.cloudbase.net/envconfig/qps-control)
- [CloudBase：EXCEED_RATELIMIT](https://docs.cloudbase.net/error-code/EXCEED_RATELIMIT)
- [腾讯云：CloudBase 计费文档](https://cloud.tencent.com/document/product/876/127357)

遇到文档和控制台不一致时，记录地域、套餐、CLI 版本和完整错误，再按当前产品能力核对。不要把某次项目的可用参数和测试结果当作永久的平台规则。
