/** 锅巴接入：连接与通知 */
export function getSchema() {
  return [
    { label: "连接与通知", component: "SOFT_GROUP_BEGIN" },
    { label: "编辑器", component: "Divider" },
    {
      field: "editor.public_url",
      label: "编辑器地址",
      bottomHelpMessage:
        "群友能打开的地址，只用来拼填表链接。例：https://example.com/queue ；本机联调填 http://127.0.0.1:7788/queue。留空时 #排队 只会回「插件还没配置好」，填好保存即可",
      component: "Input",
      componentProps: { placeholder: "https://example.com/queue" },
    },
    {
      field: "editor.bind",
      label: "编辑器本机地址",
      component: "Select",
      componentProps: { options: ["127.0.0.1", "::1"].map(value => ({ label: value, value })) },
    },
    {
      field: "editor.port",
      label: "编辑器独立端口",
      component: "InputNumber",
      componentProps: { min: 1, max: 65535 },
    },
    {
      field: "editor.trusted_proxies",
      label: "可信代理 IP",
      bottomHelpMessage: "仅当代理覆盖 X-Forwarded-For 时填写。留空只认直连地址。监听和代理设置修改后需重启。",
      component: "Select",
      componentProps: { mode: "tags", options: [] },
    },
    {
      field: "editor.token",
      label: "访问口令",
      bottomHelpMessage:
        "编辑器用的就是这一份（宿主在插件加载时把它注入编辑器），它会出现在每个人的填表链接里。留空也行：启动时会自动生成一次，之后只管显示与手改。改完要重启机器人才对编辑器生效——不重启就是「插件用新口令、编辑器还认旧口令」，链接会直接报 403",
      component: "InputPassword",
    },
    {
      field: "editor.sign_key",
      label: "身份签名密钥",
      bottomHelpMessage:
        "编辑器用的就是这一份，必须与访问口令不同（留空或相同 → 编辑器拒绝启动，宿主因此不挂载，bot 照常跑；只有本机联调的回环地址 + ABYSS_EDITOR_TEST_PATHS=1 才允许退回用口令签）。留空就行：启动时会自动生成一次。改完要重启机器人",
      component: "InputPassword",
    },
    {
      field: "editor.admin_token",
      label: "管理口令",
      bottomHelpMessage:
        "编辑器页面上用 ?a=<这段> 打开就是「主人」身份，用来维护白名单（主人的备用入口）。留空 = 不开这个入口；非空时必须与访问口令、签名密钥都不同。改完要重启机器人",
      component: "InputPassword",
    },
    { label: "群名单", component: "Divider" },
    {
      field: "roster.group",
      label: "群成员名单来源群",
      bottomHelpMessage: "从这个群拉成员名单，给编辑器当「群昵称候选」，并按 QQ 对账（改名同步 / 退群删行）。留空 = 关闭",
      component: "GSelectGroup",
      componentProps: { multiple: false, placeholder: "选择一个群" },
    },
    {
      field: "roster.cron",
      label: "名单对账周期",
      bottomHelpMessage:
        "多久扫一次群成员名单（5 段 cron，默认每天 05:00）。两次扫描之间至少隔 24 小时：群里有人不在名单里时不会立刻重扫，要立刻刷新用 #排队同步名单（主人）。改完要重启机器人才生效",
      component: "EasyCron",
      componentProps: { placeholder: "0 5 * * *", hideSecond: true },
    },
    { label: "通知（三条 @ 提醒）", component: "Divider" },
    {
      field: "notify.enable",
      label: "开启通知",
      bottomHelpMessage: "总开关：关掉后「上一位完成 @ 下一位」「开榜提醒」「清榜提醒」「月末催办」都不发（群名单同步不受影响）",
      component: "Switch",
    },
    {
      field: "notify.groups",
      label: "通知发到哪些群",
      bottomHelpMessage: "可以选多个。留空 = 上述各类通知都不发（启动日志会提示）",
      component: "GSelectGroup",
      componentProps: { multiple: true },
    },
    {
      field: "notify.crons.progress",
      label: "进度与直播轮询周期",
      bottomHelpMessage:
        "完成 / 回退检测与 @ 播报、直播状态刷新都在这一条里（5 段 cron，默认每 3 分钟）。改完要重启机器人才生效",
      component: "EasyCron",
      componentProps: { placeholder: "*/3 * * * *", hideSecond: true },
    },
    {
      field: "notify.crons.daily",
      label: "每日周期任务",
      bottomHelpMessage:
        "开榜提醒 / 清榜提醒 / 自动清榜 / 月末催办 / 每日整理在这一条里（5 段 cron，默认整点跑，内部按业务时刻判断）。清榜在每天 04:00，只要在 36 小时窗口内跑到就会补做；错过了用 #清榜 <榜名> 手动补（主人/管理员，已清过的轮次不重复清）。改完要重启机器人才生效",
      component: "EasyCron",
      componentProps: { placeholder: "0 * * * *", hideSecond: true },
    },
    {
      field: "notify.monthly_enable",
      label: "月末催办",
      bottomHelpMessage: "每月最后一天 @ 一遍还在排队的人。关掉它不影响开榜提醒与完成轮询",
      component: "Switch",
    },
    {
      field: "notify.monthly_at",
      label: "月末催办时刻",
      bottomHelpMessage: "每月最后一天到这个时刻之后当天发一次（本地时间，HH:MM）",
      component: "Input",
      componentProps: { placeholder: "12:00" },
    },
    {
      field: "notify.open_anchor",
      label: "开榜播报 @ 本榜主播",
      bottomHelpMessage:
        "某个榜开榜时，在播报末尾再加一行 @ 这一榜的主播（表头上方「主播列表」里那几位）。群里名字与表里不一样的先登记在 <插件根>\\data\\anchor-names.json，格式只有一种：`{ \"version\": 2, \"anchors\": { \"QQ 或群昵称\": [表里名1, 表里名2] } }`（一个键下可挂多个别名）；没登记的只写名字、不 @",
      component: "Switch",
    },
    { label: "主播直播（B 站）", component: "Divider" },
    {
      field: "anchor_live.enable",
      label: "查询主播直播状态",
      bottomHelpMessage:
        "定时任务查询主播区 B 站入口的「直播中 / 未开播」。#主播 与 #排队直播状态 会强制刷新全部入口，#排队 读取缓存。关闭检测时直播接口请求为零",
      component: "Switch",
    },
    {
      field: "anchor_live.push",
      label: "开播提醒",
      bottomHelpMessage:
        "主播开播时只 @ 自己发过 #排队开播提醒 订阅、且还在排队、且选的是这位主播的人；没人订阅就不发整条提醒（不 @ 全体）",
      component: "Switch",
    },
    {
      field: "anchor_live.source",
      label: "直播数据源",
      bottomHelpMessage:
        "auto（推荐）：装了 LinkFlow 3.3.0+ 就复用它缓存的直播数据，没有就自己查 B 站；self：只用本插件查；linkflow：优先 LinkFlow（桥接没就绪时仍退回自己查）。填别的值按 auto 处理",
      component: "Input",
      componentProps: { placeholder: "auto / self / linkflow" },
    },
    { label: "高级（一般不用改）", component: "Divider" },
    {
      label: "快照缓存有效期（毫秒）",
      bottomHelpMessage: "这期间连续命令不再重复拉云端。默认 30000（30 秒）",
      component: "InputNumber",
      componentProps: { min: 0, step: 1000, placeholder: "30000" },
    },
    {
      label: "拉取超时（毫秒）",
      bottomHelpMessage: "单次拉云端快照的超时。默认 15000（15 秒）",
      component: "InputNumber",
      componentProps: { min: 1000, step: 1000, placeholder: "15000" },
    },
  ]
}
