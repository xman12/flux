import Cocoa
import WebKit

@MainActor func checkReleaseCenter(_ app:App) async throws {
    let fm=FileManager.default
    let scratch=app.releaseDir.appendingPathComponent("test-"+UUID().uuidString)
    try fm.createDirectory(at:scratch,withIntermediateDirectories:true)
    defer {try? fm.removeItem(at:scratch)}
    let sample=URL(fileURLWithPath:fm.currentDirectoryPath).appendingPathComponent("dist/Flux.app")
    let v=try FluxRelease.version(sample)
    guard try FluxRelease.verify(sample).isEmpty,
          try FluxVersion("1.10.0",1)>FluxVersion("1.9.9",10) else {throw Failure("Build verification failed")}
    let bogus:Object=["tag_name":"v9.0.0","draft":false,"prerelease":false,"assets":[["name":"Flux-9.0.0-1-"+FluxRelease.arch+".dmg","browser_download_url":"https://example.invalid/other"]]]
    guard (try? FluxRelease.latest(bogus,current:v))==nil else{throw Failure("Unsafe release accepted")}
    let backup=try FluxRelease.archive(sample,in:scratch)
    let recovered=try FluxRelease.unpack(backup,in:scratch,to:scratch.appendingPathComponent("stage"))
    _=try FluxRelease.verify(recovered)
    let modified=scratch.appendingPathComponent("Flux.app")
    try fm.copyItem(at:sample,to:modified)
    try Data("bad".utf8).write(to:modified.appendingPathComponent("Contents/Resources/index.html"))
    guard (try? FluxRelease.verify(modified))==nil else{throw Failure("Damaged app accepted")}
    try FluxRelease.swap(modified,recovered)
    _=try FluxRelease.verify(modified)
    try Data("bad".utf8).write(to:scratch.appendingPathComponent(backup["file"] as! String))
    guard (try? FluxRelease.unpack(backup,in:scratch,to:scratch.appendingPathComponent("bad")))==nil else{throw Failure("Bad checksum accepted")}
    print("PASS release versions, trusted URL matching, signature, archive, tamper rejection and atomic rollback in temporary folder")
    func js(_ text:String) async throws {
        _=try await app.web.evaluateJavaScript(text+";true")
    }
    func check(_ text:String) async throws {
        for _ in 0..<90 {
            if try await app.web.evaluateJavaScript("Boolean("+text+")") as? Bool==true{return}
            try await Task.sleep(nanoseconds:100_000_000)
        }
        let status=try await app.web.evaluateJavaScript("document.querySelector('.rel-foot').textContent")
        throw Failure("Release check failed "+text+" "+String(describing:status))
    }
    try await js("var rel=q=>document.querySelector(q);window.shortcut(27)")
    try await check("rel('#relCheck')&&!rel('.rel-page').inert")
    try await js("rel('#relAuto').click()")
    try await check("rel('#relDownload')&&!rel('.rel-page').inert")
    let config=WKSnapshotConfiguration()
    config.snapshotWidth=1060
    let snap=try await app.web.takeSnapshot(configuration:config)
    if let tiff=snap.tiffRepresentation,let rep=NSBitmapImageRep(data:tiff),let png=rep.representation(using:.png,properties:[:]){
        try png.write(to:URL(fileURLWithPath:"dist/flux-releases.png"))
    }
    try await js("rel('#relAuto').click()")
    try await check("!rel('.rel-page').inert")
    try await js("rel('.rel-tabs button:nth-child(2)').click()")
    try await check("rel('#relBackup')&&!rel('.rel-page').inert")
    try await js("rel('#relBackup').click()")
    try await check("rel('.rel-line')&&!rel('.rel-page').inert")
    try await js("rel('.rel-tabs button:nth-child(3)').click()")
    try await check("rel('.rel-page').textContent.includes('Проверена')&&!rel('.rel-page').inert")
    try await js("rel('.rel-tabs button:nth-child(4)').click()")
    try await check("rel('.rel-page pre').textContent.includes('Резервная копия')&&!rel('.rel-page').inert")
    try await js("rel('#relClose').click()")
    let id=app.backups.first!["id"] as! String
    let defaults=UserDefaults.standard
    defaults.set(true,forKey:app.rel+"automatic")
    let raw=try Data(contentsOf:app.releaseDir.appendingPathComponent(id+".plist"))
    guard app.backups.first?["encrypted"] as? Bool==true,
          (try? app.readSnapshot(raw,encrypted:false))==nil else{throw Failure("Expected encrypted settings")}
    var tampered=raw
    tampered[0] ^= 1
    guard (try? app.readSnapshot(tampered,encrypted:true))==nil else{throw Failure("Modified snapshot accepted")}
    let sampleSettings=[app.layoutKey:#"{"spaces":[{"grants":{"p":["mac"]}}]}"#,
                        app.mcpKey:#"{"servers":[{"grants":[{}]}]}"#,
                        app.layoutKey+".workflows":#"{"items":[{"rule":{"next":123}}]}"#]
    let legacy=try PropertyListSerialization.data(fromPropertyList:sampleSettings,format:.binary,options:0)
    let safe=try app.readSnapshot(legacy,encrypted:false)
    guard (safe[app.layoutKey] as? String)?.contains("grants")==false,
          (safe[app.mcpKey] as? String)?.contains(#""grants":[]"#)==true,
          (safe[app.layoutKey+".workflows"] as? String)?.contains(#""paused":true"#)==true else{throw Failure("Unsafe legacy restore")}
    print("PASS encrypted snapshots, authenticated restore, legacy permission reset and paused schedules")
    try app.restoreSettings(id)
    guard !defaults.bool(forKey:app.rel+"automatic"),app.backups.count==2 else{throw Failure("Settings were not restored")}
    print("PASS update centre with mock GitHub release, diagnostic report, settings snapshot and restoration")
    app.endRelease()
    defaults.set("previous-build",forKey:app.rel+"checkedBuild")
    app.startRelease()
    guard defaults.object(forKey:app.rel+"latest")==nil,defaults.object(forKey:app.rel+"last")==nil else {throw Failure("Stale release cache")}
    print("PASS version change resets cached update offer")
}
