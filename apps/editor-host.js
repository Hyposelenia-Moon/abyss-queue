import { config } from "../components/config.js"
import { startEditorHost } from "../modules/editor-host.js"

export class AbyssEditorHost extends plugin {
  constructor() {
    super({ name: "排队表编辑器", dsc: "管理本机编辑器监听和卸载" })
  }

  async init() {
    // 恢复时仍用旧配置，后续卸载必须关闭恢复出来的实例。
    const editor = structuredClone(config.editor)
    let handle
    const restore = async () => {
      handle = await startEditorHost(editor)
    }
    this.addCleanup(() => handle?.close(), restore)
    await restore()
  }
}
