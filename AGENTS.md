# AGENTS.md

abyss-queue — TRSS-Yunzai v3 的**三路深渊排队表**插件（ESM，GPL-3.0）：群友在浏览器填表，机器人在群里出图、播报、@ 主播。
维护者：**Hyposelenia-Moon**（所有者）与**阿修 AxiuCN**（协作者）。本文件效力高于仓库内其他指令文件。
上游 `.dsh/AGENTS.md` 只作事实参考（不随仓库发布，不得重建）；未覆盖处按用户级 → bot 根 `AGENTS.md` → 本文件。
正文以各册为准（不一致按更具体那册改本文件；**改本文件不必先问**，摘要列明改了哪节）。

## 1 入口 · 数据

- **加载**：`index.js` 发现 `apps/*.js` → `modules/router.js`；`queue` 是主体，周期在 `modules/cycle.js`（北京时间）。
- **编辑器**：宿主 `apps/editor-host.js` → `modules/editor-host.js`，后端 `editor/editor.mjs` → `editor/http/server.js`。
  它是**唯一写表入口**，随 TRSS `init()` 起独立回环监听（默认 `127.0.0.1:7788`，前缀 `/queue`，排除 2536）。
- **数据**：`data/queue.json` 是**唯一事实源**，`queue.xlsx` 只是导出镜像；表里**没有 QQ 号列**，认人靠昵称 + 绑定。
  起始表 `resources/空模板.xlsx`；版本、归档、绑定与锁都在 `data/` 下且**不可配置**。
- **游戏名**：首次保存前也必填。表外查名仅限可信群名单确认在群的本人，目标 QQ 必须与登录身份一致。
- **配置**：`config/config.yaml`（不入库）→ `defSet/config.yaml` → `config.yaml.example`；锅巴 `guoba/*.js` 读写。

## 2 测试

```bash
pnpm test                            # 全量 74 套（test/ 35 + editor/test/ 39）
node test/run.mjs --list             # 只列清单
node test/run.mjs workbook anchors   # 筛选用**位置参数**（--filter= 会被忽略）
ABYSS_TEST_SYNTHETIC=1 pnpm test     # 合成样本（CI 口径）
node tools/doc-check.mjs             # 文档校验
```

每套 120 秒上限（`ABYSS_TEST_TIMEOUT_MS`），超时杀**整棵进程树**；缺前置打印「跳过」并 `exit 0`——
**跳过是结论，不是通过**。子进程时区固定 `Asia/Shanghai`。

`test/e2e/*.e2e.mjs` 是**另一层**（真 TRSS + 真 OneBot，由
[Yunzai-Plugin-CI](https://github.com/AxiuCN/Yunzai-Plugin-CI) 公共 workflow 驱动），
**不进 `pnpm test`**（`run.mjs` 只认 `*.test.mjs`）。接入档案在 `ci/profile.mjs`；
写场景前读 [`docs/测试.md`](docs/测试.md) 的「e2e 场景的边界」。## 3 红线

1. **一次授权 = 一步**：做完立刻停下汇报；「定方案」≠「开始执行」，「你看着办」不是批量授权。
2. **禁止执行 git 操作**；**不先落盘后请示**，越界就停下报告，不自行回退或补做。
3. **不碰运行实例**：不改 `<bot根>/plugins/abyss-queue` 里被跟踪的文件；临时文件只放系统临时目录，用完清理。
4. **禁止**：改框架/环境让插件工作（`plugins/other/**`、`renderers/**`、启动脚本）；`logger?.debug`；`Object.keys(mod)[0]` 挑 class；
   用 `defSet` 过滤变量当配置兜底；往仓库写真实域名/IP/QQ/群号/本机路径。
5. **子代理默认不用**：确需使用先说明并取得批准，产出按「未经复核」对待。

## 4 改代码

- **ESM**；import 用 `./` `../` `../../<dir>/`，不写盘符绝对路径。日志只 `logger?.info`/`warn`/`error`。
- **中文**：注释、`name`/`dsc`、用户文案一律简体中文；注释只讲「是什么、为什么、边界」，沿革进沿革册。
- **未匹配必须放行**（返回 `false`）；只有拦截类命令才调小 `priority` 并说明理由。
- **改配置键同改四处**：锅巴 field、`defSet` 模板变量、`DEFAULT_CONFIG`、`config.yaml.example`。
- **依赖只声明框架没有的**（运行时只有 `jszip`）；`yaml` 由框架提供，测试要读配置模板时用它，所以放在
  `devDependencies`（`npm install` 会一起装，CI 才能独立跑）；**端口现要**（`freePort()`）；**读表只一条路**（`openWorkbook()`）。
- **同一张表只允许一个写者**；编辑器用 TRSS 的 `init`、`addCleanup`、`Bot.once("exit")`。
- **断言必须能真的失败**：新增套件先还原被修的代码确认转红，再恢复入库。

## 5 交付

- **文档一轮改全**：动了代码就 `grep` 受影响的命令名、配置键、接口名、版本号、计数、下线名字，把
  `AGENTS.md`、`README.md`、`docs/*.md`、`CHANGELOG.md` 全改掉；沿革**只追加**。没跟上视为未交付。
- **每次交付给提交摘要**（`prefix: 中文描述` + 逐行 `- `），没有摘要视为未交付。
- **版本号跟着改动走**：中等及以上改动同一轮升 `version` 并在 `CHANGELOG.md` 加一节；只改注释/纯文档不动。
  平时只动后两位，**只有大方向重构才动首位**。
- **入库**：`AGENTS.md`、`README.md`、`CHANGELOG.md`、`docs/`、各 README；`.dsh/`、`config/config.yaml`、`data/`、`test/.test-tmp/` 不入。
- **样例化名、链接占位**：昵称、主播名、QQ、群号、直播间号、域名**只能虚构**（样本甲 / `100000001` / `123456789` / `example.com`）；
  真实数据只留 `data/`，唯一例外是与本项目故障/发布直接相关的部署群号。

## 6 索引与其他

[架构](docs/架构.md)、[配置](docs/配置.md)、[编辑器规范](docs/编辑器.md)、[编辑器实现](editor/README.md)、[业务口径](docs/业务口径.md)、
[测试](docs/测试.md)、[协作](docs/协作.md)、[开发说明](docs/开发说明.md)、[queue.json](docs/queue.schema.md)、
[沿革](docs/历史沿革.md)、[CHANGELOG](CHANGELOG.md)。先读对应那册，别一次全读。
[待办](docs/待办.md)是交接清单、不是规范；`§3.x` / `§十` 旧写法按[旧编号对照](docs/旧编号对照.md)查。

**流程**：只读调查 → 出方案 → **等确认** → 实施（不夹带重构）→ 验证（失败说失败、跳过说跳过）。
