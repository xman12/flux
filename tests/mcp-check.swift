import Cocoa
import WebKit

@MainActor func checkMCP(_ app:App) async throws {
    func js(_ text:String) async throws {
        _=try await app.web.evaluateJavaScript(text+";true")
    }
    func check(_ text:String) async throws {
        for _ in 0..<90 {
            if try await app.web.evaluateJavaScript("Boolean("+text+")") as? Bool==true {return}
            try await Task.sleep(nanoseconds:100_000_000)
        }
        let status=try await app.web.evaluateJavaScript("[wf('.mcp-foot').textContent,wf('#messages').textContent.slice(-300),wf('#acTitle').textContent].join(' ')")
        throw Failure("MCP check failed "+text+" "+String(describing:status))
    }
    let env=ProcessInfo.processInfo.environment
    let node=env["FLUX_MCP_NODE"]!
    let fixture=FileManager.default.currentDirectoryPath+"/tests/mcp-fixture.mjs"
    let paths=String(decoding:try JSONEncoder().encode([node,fixture]),as:UTF8.self)
    try await js("window.shortcut(26)")
    try await check("wf('#mcpName')&&!wf('.mcp-body').inert")
    try await js("""
      var mcpPaths=\(paths), mc=s=>wf(s).click(), mode=v=>{wf('.mcp-mode').value=v;wf('.mcp-mode').onchange()}
      wf('#mcpTransport').value='stdio';wf('#mcpTransport').onchange()
      wf('#mcpName').value='Локальный MCP';wf('#mcpAddress').value=mcpPaths[0];wf('#mcpArgs').value=JSON.stringify([mcpPaths[1]])
      mc('#mcpSave')
      """)
    func connect() async throws {
        try await check("wf('#mcpConnect')&&!wf('.mcp-body').inert")
        try await js("mc('#mcpConnect');mc('#mcpReview .primary')")
        try await check("wf('#mcpPing')&&document.querySelectorAll('.mcp-mode').length===2&&!wf('.mcp-body').inert")
    }
    try await connect()
    try await check("wf('.mcp-invoke').disabled")
    try await js("mode('manual')")
    try await check("!wf('.mcp-invoke').disabled&&!wf('.mcp-body').inert")
    try await js("mc('.mcp-card summary');wf('.mcp-args').value=JSON.stringify({text:'local'});mc('.mcp-invoke');mc('#mcpReview .primary')")
    try await check("wf('.mcp-output')?.textContent.includes('fixture-answer-local')&&!wf('.mcp-body').inert")
    try await js("wf('.mcp-args').value=JSON.stringify({text:'slow'});mc('.mcp-invoke');mc('#mcpReview .primary')")
    try await check("!wf('.mcp-head button').hidden")
    try await js("mc('.mcp-head button')")
    try await check("!wf('.mcp-body').inert&&!wf('#mcpPing')")
    try await connect()
    try await check("wf('.mcp-mode').value==='manual'")
    try await js("mc('#mcpDisconnect')")
    try await check("!wf('#mcpPing')&&!wf('.mcp-body').inert")
    print("PASS local stdio MCP initialization, pagination, manual invocation, cancellation, reconnect and permissions")
    try await js("mc('#mcpNew')")
    try await check("wf('#mcpName')&&!wf('.mcp-body').inert")
    try await js("wf('#mcpName').value='Тестовый HTTP';wf('#mcpAddress').value='http://127.0.0.1:\(env["FLUX_MOCK_PORT"]!)/mcp';mc('#mcpSave')")
    try await connect()
    try await js("mc('#mcpPing')")
    try await check("wf('.mcp-foot').textContent.includes('ping')&&!wf('.mcp-body').inert")
    try await js("mode('agent')")
    try await check("!wf('.mcp-body').inert&&wf('.mcp-mode').value==='agent'")
    let config=WKSnapshotConfiguration()
    config.snapshotWidth=1060
    let snap=try await app.web.takeSnapshot(configuration:config)
    if let tiff=snap.tiffRepresentation,let rep=NSBitmapImageRep(data:tiff),let png=rep.representation(using:.png,properties:[:]){
        try png.write(to:URL(fileURLWithPath:"dist/flux-mcp.png"))
    }
    try await js("mc('#mcpClose');if(!wf('#agentAuto').checked)mc('#agentAuto');agentTask('mcp-agent-case')")
    try await check("wf('#agentConfirm').open&&wf('#acBody').textContent.includes('echo.test')&&wf('#acAlways').parentElement.hidden")
    try await js("mc('#acAllow')")
    try await check("wf('#messages').textContent.includes('mcp-agent-ok')")
    try await js("window.shortcut(26)")
    try await check("wf('#mcp').open")
    try await js("mc('#mcpLog')")
    try await check("wf('.mcp-main').textContent.includes('fixture-answer-agent')")
    try await js("mc('#mcpClose')")
    print("PASS MCP Streamable HTTP session headers, JSON, SSE, ping, mandatory approval, agent round trip and result journal")
}
