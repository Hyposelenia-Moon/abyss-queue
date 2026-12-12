/**
 * Yunzai-Plugin-CI 接入档案（schema 1）
 *
 * 公共侧负责装 TRSS、起 Redis、起 bot、连 OneBot v11、注入消息、收日志、清环境；
 * 本仓库只负责业务场景（`test/e2e/*.e2e.mjs`）与这份身份/环境声明。
 *
 * 契约见 https://github.com/AxiuCN/Yunzai-Plugin-CI/blob/main/docs/契约.md
 */
export default {
  schema: 1,

  /** 插件源码就在仓库根 */
  plugin: { dir: "." },

  /**
   * 没有伴生插件：abyss-queue 的运行时依赖只有 `jszip`（框架自带 `yaml` / `express`），
   * 出图走框架自己的 puppeteer，不额外装渲染器。
   */
  companions: [],

  /** 跟框架 main 最新；要二分时才固定 ref */
  framework: { ref: null },

  /**
   * 插件依赖里需要跑构建脚本的包：没有。
   * （`jszip` 是纯 JS，没有 install 脚本。）
   */
  install: { builtDependencies: [] },

  /** 不依赖 ffmpeg 这类外部工具 */
  tools: [],

  /**
   * 合成身份。**禁止真实 QQ 号**（仓库红线：样例一律化名）。
   *
   * 群里放一个 owner（= masterId）与两个 member：
   * 主人用来验「只有主人能做的事」（如 `#排队同步名单`），
   * 两个 member 用来验「各人只看到自己那一行」这类按人区分的逻辑。
   */
  identity: {
    selfId: "10000001",
    masterId: "10000002",
    groups: [
      {
        id: "200000001",
        name: "CI 测试群",
        members: [
          { id: "10000002", nickname: "主人", role: "owner" },
          { id: "10000003", nickname: "测试用户甲", role: "member" },
          { id: "10000004", nickname: "测试用户乙", role: "member" },
        ],
      },
    ],
    friends: [{ id: "10000003", nickname: "测试用户甲" }],
  },

  /**
   * 注入给 bot 与 `pnpm test` 子进程的环境变量。
   *
   * `ABYSS_TEST_TIMEOUT_MS`：单套回归的上限（`test/run.mjs` 读它，默认 120 秒）。
   * GitHub 的 Windows runner 比本地慢不少（同一份代码本地约 100 秒跑完 74 套，
   * runner 上要 165 秒），按 120 秒/套卡边时慢的那个套件会被超时杀掉、整轮判红——
   * 那不是断言失败，是机器慢。这里给到 240 秒，留足余量。
   */
  env: {
    ABYSS_TEST_TIMEOUT_MS: "240000",
  },

  e2e: {
    dirs: ["test/e2e"],
    /** 不需要任何凭据：所有场景都只打本地框架，不碰外部服务 */
    requiresSecrets: [],
    /**
     * 单场景 60 秒、单次等待 10 秒。
     * 首次启动 bot 要装依赖 + 起 puppeteer，60 秒是给冷启动留的余量。
     */
    timeouts: { scenario: 60000, expect: 10000 },
  },
}
