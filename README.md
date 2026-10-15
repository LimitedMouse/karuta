# 歌牌 / KARUTA

听到旋律，抢下对应的动漫卡牌。一个支持多人实时对战、自由组队和观战的在线听歌抢牌网站。

![歌牌对局室：房间设置、玩家席位与动漫卡牌](docs/screenshot.png)

## 功能

- **多人房间**：2–8 名玩家实时对战，最多 16 名观众，支持断线重连。
- **169 首曲目**：每局随机抽取 12、18 或 30 张动漫卡牌。
- **个人与团队模式**：自由创建、加入和重命名队伍，房主可调整分组、均衡随机分队。
- **同步播放**：服务端管理倒计时和回合进度，支持 15 / 30 秒限时及随机起点玩法。
- **干扰曲**：每 6 张牌加入 1 首不在牌面上的歌曲，考验判断力。
- **浏览器练习**：记忆卡、听歌选卡、短音频挑战和单人模拟比赛，不调用云函数。
- **房主管理**：可观战并调整设置、管理队伍和移出成员。
- **移动端适配**：固定卡牌位置，可选择显示作品名；提供曲库试听与赛后排名。

## 快速开始

需要 Node.js 22.18+ 和 npm。在项目目录执行：

```sh
npm ci
npm run dev
```

打开 <http://127.0.0.1:8787>。可使用不同浏览器或独立浏览器配置测试多人游戏。

`npm run dev` 会先构建前端，再启动本地 Cloudflare Worker。修改代码后重新运行该命令以更新前端构建。

## 怎么玩

1. 设置昵称，创建或输入四位数字房间码加入房间，选择参赛或观战。
2. 房主设置牌数、回合时长、作品名提示及个人 / 团队模式。
3. 至少两名玩家在线并全部准备后，自动进入 10 秒开局倒计时；团队模式还要求所有玩家已分队，且至少两队有人。
4. 听歌并点击对应卡牌。服务端最先收到的正确抢答得 **+1 分**；答错 **−1 分**，本回合不能继续抢答。
5. 判断没有对应卡牌时可点击 **SKIP**，不扣分，但本回合不能再抢答。所有在线玩家均跳过或答错时，立即揭晓答案。
6. 全部回合结束后查看排名，支持并列获胜。

团队模式下，答错会锁定整个队伍本回合的抢答，SKIP 仅影响操作的玩家；团队总分决定胜负，同时记录个人贡献。比赛开始后新加入的玩家自动成为观众。检测到断线后保留 15 秒重连宽限期。

随机起点模式会为每轮统一选择 0–10 秒的音频偏移，回合限时固定为 30 秒。更完整的规则、音频同步、昵称彩蛋和重连行为见 [详细说明（英文）](docs/GAMEPLAY.md)。

## 技术栈

| 部分 | 技术 |
| --- | --- |
| 前端 | React 19、TypeScript、Vite、Lucide |
| 实时通信 | CloudBase HTTP 轮询；保留 Cloudflare WebSocket |
| 服务端 | Tencent CloudBase 云函数 / Cloudflare Workers，共用对局核心 |
| 房间状态 | CloudBase 文档数据库事务 / Durable Object 存储、Alarms |
| 素材处理 | Python、Pillow、openpyxl、FFmpeg |

```text
src/                  页面、样式、共享类型与曲目数据
worker/               房间状态、对局逻辑与音频接口
cloudbase/            HTTP 接口、事务存储及轮询适配
public/audio/         游戏音频
public/covers/        卡牌封面
scripts/              封面及音频处理工具
tests/                对局、重连、请求去重、存储及跨域测试
docs/                 详细玩法说明
index.xlsx            原始曲目表
wrangler.jsonc        Cloudflare 部署配置
```

## 常用命令

```sh
npm run build                      # TypeScript 检查与生产构建
npm run build:toy                  # Toy 静态前端
npm run build:cloudbase            # CloudBase 云函数及音频包
npm run dev:polling                # 本地轮询对战，端口 8788
npm run preview                    # 运行已构建的站点和本地 Worker
node --test tests/*.test.mjs        # 运行现有测试
npm run deploy                     # 构建并部署至 Cloudflare
```

## 部署到 Cloudflare

```sh
npx wrangler login
npm run deploy
```

在 `wrangler.jsonc` 中修改 `name` 可设置自己的 Worker 名称。部署会上传静态资源和服务端，并执行 Durable Object 的 SQLite 迁移；无需配置 R2、D1 或用户账号系统。部署成功后，Wrangler 会输出访问地址。

## 尝试 Toy 前端托管

腾讯云 CloudBase 轮询后端试验见 [CloudBase 部署与本地测试](docs/CLOUDBASE.md)。运行 `npm run dev:polling` 可在本地体验；真实部署需要创建自己的 CloudBase 环境。

Toy 托管前端、封面及曲库试听音频，对局音频通过后端临时地址获取。当前 CloudBase 配置使用 HTTP 轮询；以下步骤适用于保留的 Cloudflare WebSocket 方案。

1. 将 `.env.example` 复制为 `.env.toy.local`，把 `VITE_API_ORIGIN` 设置为现有 Cloudflare 后端的 HTTPS 地址（不带路径）。
2. 运行 `npm run deploy` 更新后端，启用 `wrangler.jsonc` 中的 Toy 跨域白名单。若实际预览页面使用其他来源域名，需要将其准确 origin 加入 `ALLOWED_ORIGINS`，多个值用逗号分隔。
3. 运行 `npm run build:toy`，产物位于 `dist-toy/`，不会覆盖 Cloudflare 使用的 `dist/`。
4. 用 Toy CLI 上传 `dist-toy/` 生成预览，检查创建房间、两人加入、音频播放及复制房间码，再决定是否提交审核。

这只改变静态资源托管，对战 WebSocket 和对局音频的访问质量仍取决于 Cloudflare 网络。

本次代码检查的修复、验证及待办见 [检查记录](docs/REVIEW.md)。

## 更新曲库与素材

本地单人练习：双击根目录的 `start-practice.cmd`，详见 [本地练习说明](docs/PRACTICE.md)。主站的“记忆”和“单人”入口也使用同一套浏览器练习模块，不创建云房间、不轮询 CloudBase；学习进度保存在当前浏览器。独立练习 worktree 保留作历史版本，后续统一维护主站。

当前使用新版 169 首曲库；`src/songs.json`、`index.xlsx`、`public/covers/` 和 `public/audio/` 来自同一份迁入包。旧版曲目 ID 的含义不能沿用。原始图片目录 `img/` 和原始音乐目录 `music/` 不纳入版本管理。

`npm run assets` 现在只校验已安装的曲库，不会重新生成或覆盖数据。它检查唯一 ID、资源完整性、内容哈希、336 × 480 WebP 封面、40 秒立体声音频及 TPZ 彩蛋：

```sh
python -m pip install pillow mutagen
npm run assets
```

迁入包已包含处理好的音频和封面，不需要再次处理。完整来源对应表及核对说明保存在本地 `output/library-import-169/`；旧资源备份在 `output/library-before-169-*/`，不进入部署包。更换曲库时必须同步构建并发布 CloudBase 后端和 Toy 前端。

Toy 上传有包体大小限制：`build:toy` 构建后自动使用 FFmpeg 将包内全部 169 首曲目转为完整 40 秒、48 kbps 立体声片段，供曲库试听和浏览器练习使用，包体约 47 MB。`public/audio/` 和 CloudBase 包使用 40 秒片段，覆盖最长 30 秒回合加最多 10 秒随机起点；TPZ 彩蛋保持独立。该步骤需要 `python -m pip install imageio-ffmpeg mutagen`。

如需从新的完整音频重新生成片段，可使用下面的工具；它按当前曲名匹配，不再使用旧版 ID 别名。先用 `--check-only` 核对对应关系，遇到重名或无法匹配时会报错：

```sh
python -m pip install imageio-ffmpeg mutagen
python scripts/prepare_audio.py "path/to/music" --check-only
python scripts/prepare_audio.py "path/to/music"
npm run build
```

匹配及处理报告保存在 `output/audio-report.json`。昵称彩蛋使用 `public/audio/tpz-intro.mp3`，具体触发规则见详细说明。

音频默认输出 64 kbps 立体声 MP3，文件名包含内容哈希；需要原编码规格时传 `--bitrate 96k`。只有已有片段时，可运行 `python scripts/compress_audio.py` 压缩并备份到 `output/audio-before-64k/`。

