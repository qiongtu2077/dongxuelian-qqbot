// 只处理本页的界面交互。认证和实际网络传输始终由原生层完成。
(() => {
  'use strict'
  const bridge = window.LianPanel
  const get = window.fetch.bind(window)

  // --- 表单与文件 --- //

  // WebView 的资源回调不提供上传内容。先在内存暂存 JSON，再由同一请求取走。
  window.fetch = async (input, init) => {
    const request = new Request(input, init)
    const url = new URL(request.url)
    if (url.origin !== location.origin || request.method === 'GET') return get(request)
    if (!['PUT','POST','DELETE'].includes(request.method)) throw new Error('不支持的请求方法')
    const key = bridge.stage(request.method, url.pathname, await request.text())
    if (!key) throw new Error('文件过大或正在上传，请稍后重试')
    try {
      return await get(url.href, {headers:{'X-Lian-Body':key}, signal:request.signal,cache:'no-store'})
    } finally {
      bridge.discard(key)
    }
  }

  // 下载由系统文件选择器确认目标位置。工作台创建链接后会立即撤销临时地址。
  document.addEventListener('click', event => {
    const link = event.target.closest('a')
    if (!link) return
    if (link.download && link.protocol === 'blob:') {
      event.preventDefault()
      get(link.href).then(response => response.blob()).then(blob => {
        const reader = new FileReader()
        reader.onload = () => bridge.save(link.download, reader.result.split(',')[1])
        reader.readAsDataURL(blob)
      }).catch(() => alert('无法读取下载内容，请重试'))
    } else if (link.href === 'http://localhost:6099/webui/' || link.pathname === '/webui/') {
      event.preventDefault()
      location.assign('/webui/')
    }
  }, true)
  // 工作台可能在文档外构造并点击下载链接，先让其事件进入本页。
  const click = HTMLAnchorElement.prototype.click
  HTMLAnchorElement.prototype.click = function () {
    if (this.isConnected || !this.download) return click.call(this)
    this.hidden = true
    document.body.appendChild(this)
    try { click.call(this) } finally { this.remove() }
  }
  window.open = url => {
    if (url === '/webui/') location.assign(url)
    return null
  }

  // --- SnowLuma 扫码桌面 --- //

  // noVNC 使用二进制套接字，只允许本实例签发的单次桌面票据。
  if (location.pathname !== '/dashboard/sl-desktop/') return
  window.WebSocket = class Desktop extends EventTarget {
    static CONNECTING = 0
    static OPEN = 1
    static CLOSING = 2
    static CLOSED = 3
    constructor(address) {
      super()
      const url = new URL(address)
      if (url.host !== location.host || url.pathname !== '/dashboard/sl-desktop/socket') throw new Error('无效桌面地址')
      this.url = address
      this.protocol = ''
      this.binaryType = 'blob'
      this.onerror = this.onmessage = this.onopen = this.onclose = null
      this.bufferedAmount = 0
      this.readyState = 0
      this.id = bridge.connect(url.searchParams.get('ticket'))
      this.receive = event => {
        const [id, type, payload] = event.detail
        if (id !== this.id) return
        let detail
        if (type === 'open') this.readyState = 1
        if (type === 'message') detail = new MessageEvent(type,{data:Uint8Array.from(atob(payload), c => c.charCodeAt(0)).buffer})
        if (type === 'close') {
          this.readyState = 3
          detail = new CloseEvent(type,{code:1000})
          parent.removeEventListener('lian-desktop', this.receive)
        }
        const next = detail || new Event(type)
        this.dispatchEvent(next)
        if (this['on'+type]) this['on'+type](next)
      }
      parent.addEventListener('lian-desktop', this.receive)
    }
    // 仅发送当前输入产生的数据，正确处理 noVNC 的缓冲区切片。
    send(data) {
      const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer,data.byteOffset,data.byteLength)
      let value = ''
      for (let i=0; i<bytes.length; i+=8192) value += String.fromCharCode(...bytes.subarray(i,i+8192))
      bridge.send(this.id,btoa(value))
    }
    // 离开桌面时立即关闭原生连接。
    close() {
      if (this.readyState >= 2) return
      this.readyState = 2
      bridge.disconnect(this.id)
    }
  }
})()
