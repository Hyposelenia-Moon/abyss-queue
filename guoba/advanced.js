/** 锅巴接入：高级 */

export function getSchema() {
  return [
    { label: "高级", component: "SOFT_GROUP_BEGIN" },
    {
      field: "_runtime_info",
      label: "当前运行版本",
      bottomHelpMessage: "只读：确认线上进程已重启并加载了哪份代码；面板只读，不会写回配置",
      component: "InputTextArea",
      componentProps: { disabled: true, rows: 6 },
    },
  ]
}
