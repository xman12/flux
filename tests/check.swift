import Cocoa
import WebKit

@MainActor func runChecks(_ app:App) {
    Task { @MainActor in
        do {
            func js(_ script:String) async throws -> String {
                try await app.web.evaluateJavaScript(script) as? String ?? ""
            }
            func typeCommand(_ command:String) async throws {
                for ch in command {
                    let literal = String(decoding:try JSONEncoder().encode(String(ch)),as:UTF8.self)
                    _ = try await js("pasteInput("+literal+"); true")
                    try await Task.sleep(nanoseconds:25_000_000)
                }
                _ = try await js("document.querySelector('.selected .xterm textarea').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',code:'Enter',keyCode:13,which:13,bubbles:true,cancelable:true}))")
            }
            func check(_ expression:String) async throws {
                for _ in 0..<90 {
                    if try await js("String(Boolean("+expression+"))") == "true" {return}
                    try await Task.sleep(nanoseconds:100_000_000)
                }
                _ = try? await js("if(document.querySelector('.managed.selected'))document.querySelector('#attach').click();true")
                print(try await js("JSON.stringify(['.mem-foot','#memoryReview','.mem-main','.git-foot','#gitReview','.git-content','.ops-foot','#infraDialog','.ops-main','.mon-status','.mon-detail','#monDialog','.wf-error','.wf-info','.wf-content','#fileStatus','#fileReview','#notice','#probeResult','#profile','#roleSummary'].map(s=>document.querySelector(s)?.textContent))"))
                print(try await js("JSON.stringify([document.querySelector('.managed.selected')?document.querySelector('#preview textarea')?.value.slice(-420):'',document.querySelector('#sshError')?.textContent,document.querySelector('.selected .ssh-banner')?.textContent,Array.from(document.querySelectorAll('.managed.selected .xterm-rows>div')).map(e=>e.textContent).join(' ').trim().slice(-420)])"))
                print(try await js("JSON.stringify(['#destination','#runError','#status','#manualStatus'].map(s=>document.querySelector(s)?.textContent))+' MSG:'+(document.querySelector('#messages')?.textContent||'').slice(-700)+' JSERR:'+(window.__jsError||'none')"))
                throw Failure("UI timeout: "+expression)
            }
            try await check("document.querySelector('#dir')?.textContent.includes('/')")
            if ProcessInfo.processInfo.environment["FLUX_RESTORE_CHECK"]=="1" {
                try await check("document.querySelectorAll('#terminals .pane').length===5 && document.querySelector('.branch.y>.pane:first-child.selected .flux-root')?.hidden && document.querySelector('#dir').textContent==='/private/tmp'")
                try await check("document.querySelector('.branch.x>.divider').getAttribute('aria-valuenow')==='55' && !document.querySelector('.block.done')")
                try await check("Array.from(document.querySelectorAll('.branch .pane-path')).every(p=>p.title==='/private/tmp')")
                try await check("document.querySelector('#profile').textContent.includes('stream-demo') && document.querySelector('#roleSummary').textContent.includes('agent-demo')")
                guard app.shells.count==4,app.shells.values.filter({processCwd($0.pid)=="/private/tmp"}).count==3 else {throw Failure("Incorrect restored shell directories")}
                try await check("document.querySelector('.managed .ssh-banner.offline button').textContent==='Подключить'")
                _ = try await js("document.querySelectorAll('nav>button:not([hidden])')[2].querySelector('button').click();true")
                try await check("document.querySelectorAll('.pane').length===4 && !document.querySelector('.managed')")
                print("PASS SSH layout is restored offline without opening connections")
                _ = try await js("window.shortcut(24);true")
                try await check("document.querySelector('#journal').open")
                _ = try await js("var j=q=>document.querySelector(q), jq=value=>{j('#journalQuery').value=value;j('#journalQuery').oninput()};jq('ssh-first');true")
                try await check("j('.journal-cmd')?.textContent.includes('echo ssh-first')")
                _ = try await js("jq('secret_value');true")
                try await check("!j('.journal-cmd')")
                _ = try await js("jq('loopback-managed false');true")
                try await check("j('.journal-detail strong')?.textContent.includes('Ошибка')")
                _ = try await js("j('#journalPin').click();jq('');true")
                try await check("j('.journal-cmd').textContent.includes('cd /private/tmp && false')&&j('#journalPin').textContent.includes('Открепить')&&j('.journal-status').textContent.includes('На диске')")
                let journalPic=WKSnapshotConfiguration()
                journalPic.snapshotWidth=920
                let journalShot=try await app.web.takeSnapshot(configuration:journalPic)
                if let tiff=journalShot.tiffRepresentation,let rep=NSBitmapImageRep(data:tiff),let png=rep.representation(using:.png,properties:[:]){
                    try png.write(to:URL(fileURLWithPath:"dist/flux-journal.png"))
                }
                _ = try await js("j('#journalRemove').click();j('#journalConfirm .primary').click();jq('loopback-managed false');true")
                try await check("!j('.journal-cmd')")
                _ = try await js("j('#journalClose').click()")
                print("PASS unified journal opt-in, SSH search after restart, error, pin and confirmed removal")
                _ = try await js("window.shortcut(1);document.querySelector('#close .primary').click();true")
                try await check("document.querySelectorAll('.pane').length===3 && !document.querySelector('.branch.y')")
                _ = try await js("document.querySelector('#spaces').click();document.querySelectorAll('.space-entry')[1].querySelector('.remove').click();document.querySelector('#close .primary').click();true")
                try await check("document.querySelector('#spaces span').textContent==='Основное' && document.querySelectorAll('.pane').length===3")
                _ = try await js("window.shortcut(19)")
                try await check("document.querySelector('#wfName')?.value==='Проверка серверов'")
                _ = try await js("document.querySelector('.wf-head button:nth-of-type(3)').click()")
                try await check("document.querySelectorAll('.wf-card').length===2&&!document.querySelector('.wf-preview')")
                _ = try await js("document.querySelector('#automation').close()")
                _ = try await js("window.shortcut(20);document.querySelector('#monSettings').click()")
                try await check("document.querySelector('#monDialog input').value==='72'&&!document.querySelector('.mon-live')")
                _ = try await js("document.querySelector('#monDialog').close();document.querySelector('#monitor').close()")
                _ = try await js("window.shortcut(21)")
                try await check("document.querySelector('.ops-side [data-page=history]')&&!document.querySelector('.ops-body').inert")
                _ = try await js("document.querySelector('.ops-side [data-page=history]').click()")
                try await check("document.querySelector('.ops-main').textContent.includes('Запустить web.service')&&!document.querySelector('.ops-main').textContent.includes('started-fixture')")
                _ = try await js("document.querySelector('#infraClose').click()")
                _ = try await js("window.shortcut(23);true")
                try await check("document.querySelector('.mem-results pre')?.textContent.includes('main')&&!document.querySelector('.mem-body').inert")
                _ = try await js("document.querySelector('.mem-side button:last-of-type').click()")
                try await check("document.querySelector('.mem-results pre')?.textContent.includes('combined')&&!document.querySelector('.mem-body').inert")
                _ = try await js("document.querySelector('.mem-tabs button:nth-child(3)').click()")
                try await check("document.querySelector('.mem-main').textContent.includes('prefer-queue')&&!document.querySelector('.mem-body').inert")
                _ = try await js("document.querySelector('.mem-card button').click();document.querySelector('#memoryReview textarea').value='edited-note';document.querySelector('#memConfirm').click()")
                try await check("document.querySelector('.mem-card pre')?.textContent.includes('edited-note')&&!document.querySelector('.mem-body').inert")
                _ = try await js("document.querySelector('.mem-card button:last-of-type').click();document.querySelector('#memConfirm').click()")
                try await check("!document.querySelector('.mem-card')&&!document.querySelector('.mem-body').inert")
                print("PASS project note edit and confirmed removal")
                _ = try await js("document.querySelector('#memClose').click()")
                _ = try await js("window.shortcut(26);true")
                try await check("document.querySelector('#mcpConnect')&&!document.querySelector('#mcpPing')")
                _ = try await js("j('#mcpLog').click();true")
                try await check("j('.mcp-main').textContent.includes('echo.test')&&!j('.mcp-main').textContent.includes('fixture-answer')")
                _ = try await js("j('#mcpClose').click()")
                print("PASS MCP profile and metadata restored without starting a process or retaining results")
                print("PASS persistent project indexes and scoped notes after restart")
                print("PASS infrastructure history restored without command output")
                print("PASS monitoring thresholds restored without automatic connections")
                print("PASS workflow library and journal restoration without output")
                print("PASS independent panes, workspace switching, restart, cwd, focus, ratio, view mode and collapse")
                _ = try await js("""
                    document.querySelector('#spaces').click()
                    document.querySelector('.space-entry [title="Переименовать"]').click()
                    document.querySelector('#spaceName').value='Проект'
                    document.querySelector('#spaceSubmit').click()
                    true
                    """)
                try await check("document.querySelector('#spaces span').textContent==='Проект'")
                guard app.bindings.first?.keyEquivalent=="b" else {throw Failure("Shortcut changed after rename")}
                _ = try await js("""
                    document.querySelector('.space-entry [title="Скопировать раскладку"]').click()
                    document.querySelector('#spaceSubmit').click()
                    true
                    """)
                try await check("document.querySelector('#spaces span').textContent==='Проект · копия' && document.querySelectorAll('.pane').length===6 && document.querySelectorAll('.tab-layout:not([hidden]) .pane').length===2")
                print("PASS workspace rename and independent copy")
                _ = try await js("window.shortcut(26);true")
                try await check("document.querySelector('#mcpName')&&!document.querySelector('#mcpConnect')")
                _ = try await js("document.querySelector('#mcpClose').click()")
                print("PASS copied workspace does not inherit MCP permissions")
                try await check("document.documentElement.hasAttribute('data-light')&&document.querySelector('#plus').title.includes('⌘B')")
                guard app.bindings.first?.keyEquivalent=="b" else {throw Failure("Hotkey restore failed")}
                print("PASS appearance persisted through restart, workspace rename and copy")
                try await check("document.querySelector('.selected .pane-path').textContent.includes('/')")
                guard let shell=app.shells.values.first else {throw Failure("No shell for banner test")}
                shell.input("sleep 1.2; false\r")
                try await check("!document.querySelector('#layoutNotice').hidden&&document.querySelector('#layoutNotice').textContent.includes('Ошибка 1')&&!document.querySelector('#layoutNotice').textContent.includes('sleep')")
                print("PASS long command notification without command or output")
                app.endRelease()
                for key in UserDefaults.standard.dictionaryRepresentation().keys where key.hasPrefix(app.rel){UserDefaults.standard.removeObject(forKey:key)}
                UserDefaults.standard.removeObject(forKey:app.mcpKey)
                UserDefaults.standard.removeObject(forKey:app.appearanceKey)
                app.shells.values.forEach{$0.stop()}
                UserDefaults.standard.removeObject(forKey:app.profileKey)
                UserDefaults.standard.removeObject(forKey:app.sshKey)
                UserDefaults.standard.removeObject(forKey:app.layoutKey)
                UserDefaults.standard.synchronize()
                exit(0)
            }
            _ = try await js("document.querySelector('#settings').click(); document.querySelector('#refresh').click()")
            try await check("document.querySelector('#models').options.length===4")
            _ = try await js("""
                const menu=document.querySelector('#models')
                menu.value='gamma'
                menu.dispatchEvent(new Event('change'))
                """)
            try await check("document.querySelector('#model').value==='gamma'")
            _ = try await js("document.querySelector('#refresh').click()")
            try await check("menu.options.length===2 && menu.options[1].value==='only' && document.querySelector('#model').value==='gamma'")
            _ = try await js("document.querySelector('#prefs .heading button').click()")
            print("PASS model selector and single-model response")
            let first = app.shells.values.first!
            _ = try await js("var wf=q=>document.querySelector(q);window.shortcut(18)")
            try await check("wf('#palette[open] input')")
            _ = try await js("wf('#palette button').click();wf('#wfAI').click();wf('#flowPopup textarea').value='example';wf('#wfGenerate').click()")
            try await check("wf('#wfSource')?.value==='echo {{word}}'")
            _ = try await js("wf('.wf-targets input').click();wf('#wfSave').click()")
            try await check("wf('.wf-info').textContent==='Сохранено'")
            _ = try await js("wf('#wfSchedule').click();wf('#flowPopup input').value='sample';wf('#wfConfirm').click()")
            try await check("wf('.wf-content').textContent.includes('Следующий запуск')")
            _ = try await js("wf('.wf-head button:nth-of-type(2)').click();wf('.wf-card button:last-child').click()")
            try await check("!wf('.wf-card')")
            _ = try await js("wf('.wf-head button').click();wf('#wfRun').click();wf('#flowPopup input').value='workflow-ok';wf('#wfConfirm').click()")
            try await check("wf('.wf-state')?.textContent==='Успешно'&&wf('.wf-preview')?.textContent.includes('workflow-ok')")
            _ = try await js("""
              wf('.wf-head button').click();wf('#wfSchedule').click()
              wf('#flowPopup input').value='clock-ok'
              var due=new Date(Date.now()+3000)
              wf('#flowPopup input[type=datetime-local]').value=new Date(+due-due.getTimezoneOffset()*60000).toISOString().slice(0,19)
              wf('#wfConfirm').click()
              true
              """)
            try await check("!wf('#flowPopup').open")
            _ = try await js("wf('.wf-head button:nth-of-type(3)').click()")
            try await check("wf('.wf-state')?.textContent==='Успешно'&&wf('.wf-preview')?.textContent.includes('clock-ok')")
            _ = try await js("wf('.wf-head button').click();wf('#wfSource').value='sleep 15';wf('#wfSource').dispatchEvent(new Event('input',{bubbles:true}));wf('#wfSave').click()")
            try await check("wf('.wf-info').textContent==='Сохранено'")
            _ = try await js("wf('#wfRun').click();wf('#wfConfirm').click()")
            try await check("wf('#wfStop')&&wf('.wf-card')")
            _ = try await js("wf('#wfStop').click()")
            try await check("wf('.wf-state')?.textContent==='Остановлено'")
            print("PASS workflow timer execution and process cancellation")
            _ = try await js("wf('.wf-head button').click();wf('#wfSource').value='false\\necho unreachable';wf('#wfSource').dispatchEvent(new Event('input',{bubbles:true}));wf('#wfSave').click()")
            try await check("wf('.wf-info').textContent==='Сохранено'")
            _ = try await js("wf('#wfRun').click();wf('#wfConfirm').click()")
            try await check("wf('.wf-state')?.textContent==='Ошибка'&&document.querySelectorAll('.wf-card').length===1")
            _ = try await js("wf('#automation').close()")
            print("PASS workflow palette, generation, schedule, parameters, local run, failure journal")
            let gitFixture=ProcessInfo.processInfo.environment["FLUX_GIT_FIXTURE"]!
            let gitLiteral=String(decoding:try JSONEncoder().encode(gitFixture),as:UTF8.self)
            _ = try await js("window.shortcut(22);wf('#gitDir').value="+gitLiteral+";wf('#gitOpen').click()")
            try await check("wf('#gitResolve')&&!wf('.git-area').inert")
            _ = try await js("wf('#gitResolve').click()")
            try await check("wf('#fileReview[open] input')?.value.includes('конфликт')")
            _ = try await js("wf('#fileReview .primary').click()")
            try await check("wf('#fileReview .diff-add')?.textContent.includes('combined')")
            _ = try await js("wf('#fileReview .primary').click();window.shortcut(17)")
            try await check("wf('#fileStatus').textContent.includes('Сохранено')")
            _ = try await js("wf('#fileBack').click()")
            try await check("!wf('#filesView').open&&!wf('.git-area').inert&&wf('.git-diff').textContent.includes('combined')")
            _ = try await js("wf('[data-git=stage]').click()")
            try await check("wf('#gitReview[open] #gitConfirm')")
            _ = try await js("wf('#gitConfirm').click()")
            try await check("wf('[data-git=unstage]')&&!wf('.git-area').inert&&!wf('#gitReview').open")
            _ = try await js("wf('#gitGenerate').click()")
            try await check("wf('#gitReview[open] textarea')?.value.includes('combined')")
            _ = try await js("wf('#gitReview .primary').click()")
            try await check("wf('#gitMessage').value==='Merge combined config'")
            let gitPic=WKSnapshotConfiguration()
            gitPic.snapshotWidth=920
            let gitShot=try await app.web.takeSnapshot(configuration:gitPic)
            if let tiff=gitShot.tiffRepresentation,let rep=NSBitmapImageRep(data:tiff),let png=rep.representation(using:.png,properties:[:]){
                try png.write(to:URL(fileURLWithPath:"dist/flux-git.png"))
            }
            _ = try await js("wf('#gitCommit').click()")
            try await check("wf('#gitReview[open] #gitConfirm')")
            _ = try await js("wf('#gitConfirm').click()")
            try await check("wf('#gitReview[open] pre')?.textContent.includes('Merge combined config')&&!wf('.git-area').inert")
            _ = try await js("wf('#gitReview .row button').click();wf('.git-tabs button:nth-child(4)').click()")
            try await check("wf('.git-log')?.textContent.includes('Merge combined config')")
            _ = try await js("wf('.git-tabs button:nth-child(3)').click()")
            try await check("wf('.git-rows')?.textContent.includes('feature')&&!wf('.git-area').inert")
            _ = try await js("wf('#gitClose').click()")
            print("PASS Git UI conflict, AI draft and save, stage, generated commit, graph and branches")
            let editorPath=FileManager.default.currentDirectoryPath+"/dist/test-home/editor-"+UUID().uuidString+".py"
            let editorName=URL(fileURLWithPath:editorPath).lastPathComponent
            try "print(1)".write(toFile:editorPath,atomically:true,encoding:.utf8)
            _ = try await js("var fe=q=>document.querySelector(q), feFile=()=>fe('.file-tree button[title$=\"/"+editorName+"\"]'); fe('#files').click()")
            try await check("feFile()")
            _ = try await js("feFile().click()")
            try await check("fe('.cm-line span')&&fe('.cm-lineNumbers')&&fe('.cm-content').textContent.includes('print(1)')")
            _ = try await js("window.shortcut(2)")
            try await check("fe('.cm-search input[name=replace]')")
            _ = try await js("fe('.cm-search button[name=close]').click(); fe('#fileAI').click(); fe('#fileReview input').value='change'; fe('#fileReview .primary').click()")
            try await check("fe('#fileReview .diff-add')?.textContent.includes('print(2)')")
            _ = try await js("fe('#fileReview .primary').click()")
            try await check("!fe('#fileSave').disabled&&fe('.cm-content').textContent.includes('print(2)')")
            _ = try await js("fe('.file-side button').click();fe('#fileReview input').value='example/new.yml';fe('#fileReview .primary').click()")
            try await check("document.querySelectorAll('.file-tab').length===2&&fe('.file-tools select').value==='YAML'")
            _ = try await js("fe('.file-tab button').click()")
            try await check("fe('.cm-content').textContent.includes('print(2)')")
            let filePicture=WKSnapshotConfiguration()
            filePicture.snapshotWidth=920
            let fileSnap=try await app.web.takeSnapshot(configuration:filePicture)
            if let tiff=fileSnap.tiffRepresentation,let rep=NSBitmapImageRep(data:tiff),let png=rep.representation(using:.png,properties:[:]){
                try png.write(to:URL(fileURLWithPath:"dist/flux-editor.png"))
            }
            _ = try await js("fe('#fileBack').click(); window.shortcut(16)")
            try await check("feFile()&&!fe('.file-body').inert&&fe('.cm-content').textContent.includes('print(2)')")
            guard try String(contentsOfFile:editorPath,encoding:.utf8)=="print(1)" else {throw Failure("editor wrote before save")}
            _ = try await js("window.shortcut(17)")
            try await check("fe('#fileStatus').textContent.includes('Сохранено')")
            guard try String(contentsOfFile:editorPath,encoding:.utf8)=="print(2)" else {throw Failure("editor save")}
            _ = try await js("fe('#fileVersions').click()")
            try await check("fe('.file-history button')")
            _ = try await js("fe('.file-history button').click()")
            try await check("fe('#fileReview .diff-add')?.textContent.includes('print(1)')")
            _ = try await js("fe('#fileReview .primary').click();window.shortcut(17)")
            try await check("fe('#fileStatus').textContent.includes('Сохранено')")
            guard try String(contentsOfFile:editorPath,encoding:.utf8)=="print(1)" else {throw Failure("editor restore")}
            _ = try await js("window.shortcut(1);window.shortcut(1);fe('#fileReview .primary').click()")
            try await check("!fe('.file-body').inert&&!fe('.file-tab')")
            _ = try await js("fe('#fileBack').click()")
            print("PASS editor highlighting, search panel, AI review, draft, save and backup restore")

            _ = try await js("window.shortcut(24);true")
            try await check("fe('#journal').open")
            _ = try await js("fe('#journalOptions').click();true")
            try await check("fe('#journalMode').value==='session'")
            _ = try await js("fe('#journalMode').value='full';fe('#journalSave').click();true")
            try await check("!fe('#journalPrefs').open&&fe('.journal-status').textContent.includes('На диске')")
            _ = try await js("fe('#journalClose').click()")
            first.input("echo API_KEY=secret_value; printf 'flux-%d\\n' 42\r")
            try await Task.sleep(nanoseconds:500_000_000)
            _ = try await js("document.querySelector('#history').click()")
            try await check("document.querySelector('#blocks pre')?.textContent.includes('flux-42')")
            try await check("document.querySelector('.block.done .block-code')?.textContent.includes('0')")
            try await check("document.querySelector('.editor-ta') && !document.querySelector('.editor').hidden")
            _ = try await js("""
                var ta=document.querySelector('.editor-ta')
                ta.value='export FLUX_TEST=1'
                ta.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',code:'Enter',keyCode:13,which:13,bubbles:true,cancelable:true}))
                true
                """)
            try await check("document.querySelectorAll('.block.done').length>=2 && document.querySelector('.editor-ta').value===''")
            _ = try await js("window.webkit.messageHandlers.flux.postMessage({op:'complete',id:1,text:'ech',cursor:3}).then(r=>{window.fluxCompleteOk=r.words.includes('echo')});true")
            try await check("window.fluxCompleteOk===true")
            _ = try await js("""
                var ta=document.querySelector('.editor-ta')
                ta.value='export FLUX_A=1'
                ta.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',code:'Enter',keyCode:13,which:13,bubbles:true,cancelable:true}))
                true
                """)
            try await check("document.querySelectorAll('.block.done').length>=3")
            _ = try await js("""
                var ta=document.querySelector('.editor-ta')
                ta.value=''
                ta.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowUp',code:'ArrowUp',keyCode:38,which:38,bubbles:true,cancelable:true}))
                true
                """)
            try await check("document.querySelector('.editor-ta').value==='export FLUX_A=1'")
            _ = try await js("""
                var ta=document.querySelector('.editor-ta')
                ta.value='export FLUX_'
                ta.setSelectionRange(ta.value.length,ta.value.length)
                ta.dispatchEvent(new Event('input',{bubbles:true}))
                true
                """)
            try await check("document.querySelector('.editor-hl .ghost')")
            _ = try await js("""
                var ta=document.querySelector('.editor-ta')
                ta.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',code:'ArrowRight',keyCode:39,which:39,bubbles:true,cancelable:true}))
                true
                """)
            try await check("document.querySelector('.editor-ta').value==='export FLUX_A=1'")
            _ = try await js("""
                var ta=document.querySelector('.editor-ta')
                ta.value='e'
                ta.setSelectionRange(1,1)
                ta.dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',code:'Tab',keyCode:9,which:9,bubbles:true,cancelable:true}))
                true
                """)
            try await check("!document.querySelector('.cpop').hidden && document.querySelectorAll('.cpop-item').length>1")
            _ = try await js("""
                var ta=document.querySelector('.editor-ta')
                ta.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',code:'Escape',keyCode:27,which:27,bubbles:true,cancelable:true}))
                ta.value=''
                ta.dispatchEvent(new Event('input',{bubbles:true}))
                true
                """)
            try await check("document.querySelector('.cpop').hidden")
            _ = try await js("""
                var editFlux=value=>{ta.value=value;ta.dispatchEvent(new Event('input',{bubbles:true}))}
                var keyFlux=key=>ta.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}))
                editFlux('git ch')
                editFlux('git sta')
                true
                """)
            try await check("!document.querySelector('.cpop').hidden && document.querySelector('.cpop-item.on .cpop-label').textContent==='status' && ta.value==='git sta'")
            _ = try await js("keyFlux('ArrowDown');keyFlux('ArrowDown');keyFlux('Enter');true")
            try await check("ta.value==='git stash' && document.querySelector('.cpop').hidden")
            _ = try await js("editFlux('git log --on');true")
            try await check("document.querySelector('.editor-hl .ghost')?.textContent==='eline'")
            _ = try await js("keyFlux('Tab');true")
            try await check("ta.value==='git log --oneline'")
            _ = try await js("editFlux('ech');true")
            try await check("!document.querySelector('.cpop').hidden && document.querySelector('.cpop-item.on .cpop-label').textContent==='echo'")
            _ = try await js("keyFlux('Escape');true")
            try await check("ta.value==='ech' && document.querySelector('.cpop').hidden && !document.querySelector('.editor-hl .ghost')")
            _ = try await js("editFlux('');true")
            print("PASS Warp blocks, input editor and native completion")
            _ = try await js("document.querySelector('#blocks .heading button')?.click();true")
            _ = try await js("""
                var ta=document.querySelector('.editor-ta')
                ta.value='ls -la /tmp | grep foo'
                ta.dispatchEvent(new Event('input',{bubbles:true}))
                true
                """)
            try await Task.sleep(nanoseconds: 400_000_000)
            let snap = try await app.web.takeSnapshot(configuration: WKSnapshotConfiguration())
            if let tiff = snap.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff), let png = rep.representation(using: .png, properties: [:]) {
                try png.write(to: URL(fileURLWithPath: FileManager.default.currentDirectoryPath + "/dist/flux-ui.png"))
            }
            for base in ["http://172.16.0.1/v1","http://10.2.3.4/v1","http://192.168.31.106:8888/v1","https://example.com/v1"] {
                _ = try app.api.endpoint(base)
            }
            for base in ["http://172.32.0.1/v1","http://192.168.1.1.example.org","http://192.168.1.1@example.org","http://8.8.8.8/v1"] {
                if (try? app.api.endpoint(base)) != nil { throw Failure("Invalid URL accepted") }
            }
            try await check("['live','mac','manual'].every(id=>!document.getElementById(id).checked)")
            _ = try await js("document.querySelector('#live').click();document.querySelector('#manual').click()")
            _ = try await js("document.querySelector('#analyze').click()")
            try await check("document.querySelector('#messages .execute')")
            _ = try await js("document.querySelector('#messages .execute').click()")
            try await check("document.querySelector('#run[open] .primary:enabled')")
            _ = try await js("document.querySelector('#run button').click()")
            try await check("!document.querySelector('#run[open]') && !document.querySelector('#blocks').textContent.includes('agent-74')")
            _ = try await js("document.querySelector('#messages .execute').click()")
            try await check("document.querySelector('#run[open] .primary:enabled') && document.querySelector('#follow').checked")
            _ = try await js("document.querySelector('#run .primary').click()")
            try await check("document.querySelector('#messages').textContent.includes('result checked')")
            _ = try await js("""
                document.querySelector('#live').click()
                const promptBox = document.querySelector('#composer textarea')
                promptBox.value='без контекста'
                promptBox.dispatchEvent(new Event('input'))
                document.querySelector('#send').click()
                """)
            try await check("document.querySelector('#messages').textContent.includes('without context')")
            print("PASS screen context, masking, confirmation, execution, follow-up, opt-out")
            let fixture = URL(fileURLWithPath:FileManager.default.currentDirectoryPath).appendingPathComponent("dist/fixture/ssh")
            first.input("'"+fixture.path.replacingOccurrences(of:"'",with:"'\\''")+"'\r")
            try await check("document.querySelector('#status').textContent.includes('Выполняется')")
            try await check("""
                (()=>{document.querySelector('#attach').click()
                const ready=document.querySelector('#preview textarea').value.includes('test@remote:~$')
                document.querySelector('#preview button').click()
                return ready})()
                """)
            _ = try await js("document.querySelector('#messages .execute').click()")
            try await check("document.querySelector('#run[open] .primary:enabled') && document.querySelector('#destination').textContent.startsWith('SSH') && !document.querySelector('#follow').checked")
            _ = try await js("document.querySelector('#run .primary').click()")
            try await check("!document.querySelector('#status').textContent")
            _ = try await js("document.querySelector('#history').click()")
            try await check("document.querySelector('#blocks pre')?.textContent.includes('fixture-ok')")
            print("PASS simulated SSH session with follow-up disabled")
            _ = try await js("document.querySelector('#live').click()")
            first.input("'"+fixture.path.replacingOccurrences(of:"'",with:"'\\''")+"'\r")
            try await check("document.querySelector('#status').textContent.includes('Выполняется')")
            try await check("""
                (()=>{document.querySelector('#attach').click()
                const ready=document.querySelector('#preview textarea').value.endsWith('test@remote:~$')
                document.querySelector('#preview button').click()
                return ready})()
                """)
            _ = try await js("document.querySelector('#messages .execute').click()")
            try await check("document.querySelector('#run[open] .primary:enabled') && !document.querySelector('#wrapper').hidden && document.querySelector('#follow').checked")
            _ = try await js("document.querySelector('#run .primary').click()")
            try await check("document.querySelector('#messages').textContent.includes('SSH result checked')")
            print("PASS automatic SSH follow-up with isolated output and exit status")
            try await check("!document.querySelector('#status').textContent && document.querySelector('#manual').checked")
            _ = try await js("""
                window.pasteInput = value=>{
                    const e=new Event('paste',{bubbles:true,cancelable:true})
                    Object.defineProperty(e,'clipboardData',{value:{getData:()=>value}})
                    document.querySelector('.selected .xterm textarea').dispatchEvent(e)
                }
                window.screenEnds = value=>{
                    document.querySelector('#attach').click()
                    const ready=document.querySelector('#preview textarea').value.endsWith(value)
                    document.querySelector('#preview button').click()
                    return ready
                }
                true
                """)
            first.input("'"+fixture.path.replacingOccurrences(of:"'",with:"'\\''")+"' manual\r")
            try await check("screenEnds('Password:[скрыто]')")
            _ = try await js("pasteInput('hidden-login\\r')")
            try await check("screenEnds('manual@server:~$')")
            _ = try await js("pasteInput('check-one')")
            try await check("screenEnds('check-one')")
            _ = try await js("pasteInput('\\r')")
            try await check("document.querySelector('#messages').textContent.includes('slow-finish')")
            _ = try await js("pasteInput('check-two\\r')")
            try await check("document.querySelector('#manualStatus').textContent.includes('1')")
            try await check("document.querySelector('#messages').textContent.includes('second manual checked')")
            _ = try await js("document.querySelector('#manual').click();pasteInput('ignored\\r')")
            try await check("screenEnds('manual@server:/tmp$') && document.querySelector('#preview textarea').value.includes('should-not-send')")
            try await Task.sleep(nanoseconds:500_000_000)
            try await check("document.querySelectorAll('#messages article.user').length===6 && !document.querySelector('#messages').textContent.includes('hidden-login')")
            _ = try await js("pasteInput('exit\\r')")
            print("PASS typed SSH commands, prompt changes, password exclusion, queue and opt-out")
            if let user=ProcessInfo.processInfo.environment["FLUX_SSH_USER"], let port=ProcessInfo.processInfo.environment["FLUX_SSH_PORT"], Int(port) != nil {
                try await check("!document.querySelector('#status').textContent")
                _ = try await js("document.querySelector('#manual').click()")
                let known=fixture.deletingLastPathComponent().appendingPathComponent("known_hosts").path
                first.input("/usr/bin/ssh -F /dev/null -tt -oBatchMode=yes -oStrictHostKeyChecking=yes -oUserKnownHostsFile='"+known+"' -p "+port+" "+user+"@127.0.0.1\r")
                try await check("screenEnds('test@loopback:~$')")
                print("OpenSSH target",commandTarget(first.fd,first.pid))
                try await typeCommand("echo ssh-first")
                try await check("screenEnds('loopback ➤')")
                try await check("document.querySelector('#messages').textContent.includes('checked ssh-first')")
                try await typeCommand("echo ssh-second")
                try await check("document.querySelector('#messages').textContent.includes('checked ssh-second')")
                _ = try await js("fe('#files').click()")
                try await check("fe('#fileReview[open] .primary')")
                _ = try await js("fe('#fileReview .primary').click()")
                try await check("feFile()")
                _ = try await js("feFile().click()")
                try await check("fe('.cm-content')?.textContent.includes('print(1)')")
                _ = try await js("window.shortcut(2)")
                try await check("fe('.cm-search input[name=replace]')")
                _ = try await js("fe('.cm-search input[name=search]').value='1';fe('.cm-search input[name=replace]').value='3';fe('.cm-search input[name=replace]').dispatchEvent(new Event('change'));fe('.cm-search button[name=replaceAll]').click()")
                try await check("fe('.cm-content').textContent.includes('print(3)')")
                _ = try await js("window.shortcut(17)")
                try await check("fe('#fileStatus').textContent.includes('Сохранено')")
                guard try String(contentsOfFile:editorPath,encoding:.utf8)=="print(3)" else {throw Failure("editor SSH save")}
                _ = try await js("fe('#fileBack').click()")
                print("PASS OpenSSH editor tree, read, replace all and save")
                _ = try await js("""
                    var a=document.querySelector('#agent'); if(!a.checked)a.click()
                    var au=document.querySelector('#agentAuto'); if(!au.checked)au.click()
                    var ta=document.querySelector('.editor-ta')
                    ta.value='агент-ssh'
                    ta.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',code:'Enter',keyCode:13,which:13,bubbles:true,cancelable:true}))
                    true
                    """)
                try await check("document.querySelector('#messages').textContent.includes('agent-ssh-done')")
                try await check("!document.querySelector('.editor').hidden")
                let sshAgentPath=FileManager.default.currentDirectoryPath+"/dist/test-home/agent-ssh.txt"
                guard FileManager.default.fileExists(atPath:sshAgentPath),
                      (try? String(contentsOfFile:sshAgentPath,encoding:.utf8))=="agent-ssh-created\n"
                else {throw Failure("SSH agent did not create the remote file")}
                try? FileManager.default.removeItem(atPath:sshAgentPath)
                try await check("!document.querySelector('#agentAuto').checked")
                print("PASS agent inside real SSH session")
                _ = try await js("""
                    window.agentTask=text=>{
                      var box=document.querySelector('#composer textarea')
                      box.value=text
                      box.dispatchEvent(new Event('input'))
                      document.querySelector('#send').click()
                    }
                    agentTask('disconnect-check')
                    """)
                try await check("document.querySelector('#agentConfirm').open")
                first.input("exit\r")
                try await check("!document.querySelector('#agentConfirm').open && document.querySelector('#messages').textContent.includes('SSH завершён.') && !JSON.parse(window.__fluxDebug()).agent")
                try await check("!document.querySelector('.blockflow').textContent.includes('unexpected-after-ssh')")
                _ = try await js("document.querySelector('#agent').click();true")
                print("PASS SSH disconnect during pending approval")
                print("PASS OpenSSH + interactive bash + custom prompt")
            }
            try await check("!document.querySelector('#status').textContent")
            if ProcessInfo.processInfo.environment["FLUX_LAN_TEST"] == "1" {
                do {
                    _ = try await app.api.request(["op":"models","base":"http://192.168.31.106:8888/v1","token":""])
                    print("LAN model list received")
                } catch let error as Failure where error.localizedDescription.contains("401") {
                    print("PASS LAN · HTTP 401 requires Bearer")
                }
            }
            _ = try await js("document.querySelector('#viewmode').click()")
            try await check("document.querySelector('.flux-root').hidden")
            _ = try await js("document.querySelector('#viewmode').click()")
            try await check("!document.querySelector('.flux-root').hidden && document.querySelectorAll('.block.done').length>=2")
            print("PASS classic/blocks mode toggle")
            _ = try await js("""
                window.__jsError=''
                window.addEventListener('error',e=>{window.__jsError+=e.message+'; '})
                var a=document.querySelector('#agent'); if(!a.checked)a.click()
                var au=document.querySelector('#agentAuto'); if(!au.checked)au.click()
                var box=document.querySelector('#composer textarea')
                document.querySelector('#attach').click()
                document.querySelector('#preview textarea').value='test-attachment'
                document.querySelector('#preview .primary').click()
                box.value='агент-тест'
                box.dispatchEvent(new Event('input'))
                document.querySelector('#send').click()
                true
                """)
            try await check("document.querySelector('#messages').textContent.includes('agent-done') && document.querySelector('.blockflow').textContent.includes('agent-run')")
            let agentPath=FileManager.default.currentDirectoryPath+"/dist/test-home/agent-created.txt"
            guard FileManager.default.fileExists(atPath:agentPath),
                  (try? String(contentsOfFile:agentPath,encoding:.utf8))=="agent-created\n"
            else {throw Failure("Agent did not create the file")}
            try? FileManager.default.removeItem(atPath:agentPath)
            print("PASS agent mode end-to-end with tool calling")
            try await check("!document.querySelector('#agentAuto').checked")
            _ = try await js("""
                document.querySelector('#agent').click()
                var mac=document.querySelector('#mac');if(!mac.checked)mac.click()
                var ta=document.querySelector('.editor-ta')
                ta.value='echo flux-local-check'
                ta.dispatchEvent(new Event('input',{bubbles:true}))
                ta.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}))
                true
                """)
            try await check("document.querySelector('#messages').textContent.includes('local-auto-ok')")
            print("PASS local manual autoanalysis and chat after agent")
            _ = try await js("document.querySelector('#agent').click();agentTask('cancel-check')")
            try await check("document.querySelector('#agentConfirm').open")
            _ = try await js("document.querySelector('#acAlways').click();document.querySelector('#acAllow').click();true")
            try await check("JSON.parse(window.__fluxDebug()).running==='sleep 20'")
            _ = try await js("document.querySelector('#send').click();true")
            try await check("!document.querySelector('#agentAuto').checked && document.querySelector('#messages').textContent.includes('Прервать в терминале')")
            _ = try await js("Array.from(document.querySelectorAll('#messages button')).find(b=>b.textContent.includes('Прервать в терминале')).click();true")
            try await check("document.querySelector('#agentConfirm').open && document.querySelector('#acTitle').textContent.includes('Ctrl+C')")
            _ = try await js("document.querySelector('#acAllow').click();true")
            try await check("!JSON.parse(window.__fluxDebug()).running && !document.querySelector('#messages').textContent.includes('Прервать в терминале')")
            print("PASS scoped permission, cancellation and confirmed interruption")
            let servicePath=FileManager.default.currentDirectoryPath+"/dist/test-home/flux-service-test.conf"
            try "mode=old\n".write(toFile:servicePath,atomically:true,encoding:.utf8)
            _ = try await js("""
                document.querySelector('#serviceSettings').click()
                document.querySelector('#production').checked=true
                document.querySelector('#servicePreset').value='custom'
                document.querySelector('#servicePath').value='flux-service-test.conf'
                document.querySelector('#serviceCheck').value='grep -q ^mode= flux-service-test.conf'
                document.querySelector('#serviceApply').value='cp flux-service-test.conf flux-service-test.live'
                document.querySelector('#serviceHealth').value='cmp flux-service-test.conf flux-service-test.live'
                document.querySelector('#serviceDialog .primary').click()
                agentTask('admin-change')
                true
                """)
            try await check("document.querySelector('#messages').textContent.includes('Запись запрещена') && !JSON.parse(window.__fluxDebug()).agent")
            guard try String(contentsOfFile:servicePath,encoding:.utf8)=="mode=old\n" else {throw Failure("Read only mode failed")}
            _ = try await js("""
                var accessMode=document.querySelector('#access')
                accessMode.value='confirm'
                accessMode.dispatchEvent(new Event('change'))
                agentTask('admin-change')
                true
                """)
            try await check("document.querySelector('#agentConfirm').open && document.querySelector('#acTitle').textContent.includes('план') && document.querySelector('#acAlways').parentElement.hidden")
            _ = try await js("document.querySelector('#acAllow').click();true")
            try await check("document.querySelector('#agentConfirm').open && document.querySelector('.diff-del')?.textContent.includes('mode=old') && document.querySelector('.diff-add')?.textContent.includes('mode=new')")
            let diffPic=WKSnapshotConfiguration()
            diffPic.snapshotWidth=920
            let diffSnap=try await app.web.takeSnapshot(configuration:diffPic)
            if let tiff=diffSnap.tiffRepresentation,let rep=NSBitmapImageRep(data:tiff),let png=rep.representation(using:.png,properties:[:]){
                try png.write(to:URL(fileURLWithPath:FileManager.default.currentDirectoryPath+"/dist/flux-admin.png"))
            }
            _ = try await js("document.querySelector('#acAllow').click();true")
            try await check("document.querySelector('#messages').textContent.includes('admin-verified') && !JSON.parse(window.__fluxDebug()).agent")
            guard try String(contentsOfFile:servicePath,encoding:.utf8)=="mode=new\n" else {throw Failure("Deployment failed")}
            _ = try await js("Array.from(document.querySelectorAll('.change-card button')).at(-1).click();true")
            try await check("document.querySelector('#agentConfirm').open && document.querySelector('.diff-add')?.textContent.includes('mode=old')")
            _ = try await js("document.querySelector('#acAllow').click();true")
            try await check("document.querySelector('#messages').textContent.includes('Откат проверен') && !JSON.parse(window.__fluxDebug()).agent")
            guard try String(contentsOfFile:servicePath,encoding:.utf8)=="mode=old\n" else {throw Failure("Rollback failed")}
            print("PASS production read-only enforcement, plan, exact diff, deployment and manual rollback")
            let snap2 = try await app.web.takeSnapshot(configuration: WKSnapshotConfiguration())
            if let tiff = snap2.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff), let png = rep.representation(using: .png, properties: [:]) {
                try png.write(to: URL(fileURLWithPath: FileManager.default.currentDirectoryPath + "/dist/flux-agent.png"))
            }
            _ = try await js("document.querySelector('#plus').click()")
            try await check("document.querySelectorAll('nav > button').length===2")
            guard app.shells.count == 2 else {throw Failure("Expected two shells")}
            print("PASS WebKit, zsh, command output and tabs")
            // Test independent PTYs, two split directions and an application
            // restart with all prior processes closed. A unique key isolates the test layout.
            try await check("document.querySelector('.pane.selected .pane-path').title.startsWith('/')")
            let second=app.shells.values.first(where:{$0 !== first})!
            second.input("cd /private/tmp\r")
            try await check("document.querySelector('#dir').textContent==='/private/tmp'")
            try await check("document.querySelector('.pane.selected .pane-path').title==='/private/tmp'")
            _ = try await js("document.querySelector('#splitRight').click();true")
            try await check("document.querySelectorAll('.branch.x .pane').length===2 && document.querySelector('#dir').textContent==='/private/tmp'")
            _ = try await js("window.shortcut(11);true")
            try await check("document.querySelectorAll('.branch.y .pane').length===2 && document.querySelector('#dir').textContent==='/private/tmp'")
            try await check("Array.from(document.querySelectorAll('.branch .pane')).every(e=>e.clientWidth>=230 && e.clientHeight>=150)")
            guard app.shells.count==4 else {throw Failure("Expected four independent PTYs")}
            _ = try await js("""
                var sep=document.querySelector('.branch.x>.divider')
                sep.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}))
                window.shortcut(13)
                true
                """)
            try await check("document.querySelector('.branch.y>.pane:first-child').classList.contains('selected') && document.querySelector('.branch.x>.divider').getAttribute('aria-valuenow')==='55'")
            _ = try await js("""
                var mac=document.querySelector('#mac');if(mac.checked)mac.click()
                var ta=document.querySelector('.selected .editor-ta')
                ta.value='echo pane-unique'
                ta.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}))
                true
                """)
            try await check("document.querySelector('.selected .block.done')?.textContent.includes('pane-unique') && !document.querySelector('.branch.x>.pane').textContent.includes('pane-unique')")
            _ = try await js("document.querySelector('#spaces').click();document.querySelector('#spaceName').value='Серверы';document.querySelector('#spaceSubmit').click();true")
            try await check("document.querySelector('#spaces span').textContent==='Серверы' && document.querySelectorAll('nav>button:not([hidden])').length===1")
            guard app.shells.count==5 else {throw Failure("Workspace switch closed running PTYs")}
            _ = try await js("document.querySelector('#spaces').click();document.querySelector('.space-open').click();true")
            try await check("document.querySelector('.selected .block.done')?.textContent.includes('pane-unique')")
            _ = try await js("""
                window.modelCopy=(id,name)=>{
                  document.querySelector('#copyProvider').click()
                  document.querySelector('#profileName').value=name
                  document.querySelector('#model').value=id
                  document.querySelector('#model').dispatchEvent(new Event('input'))
                }
                document.querySelector('#settings').click()
                modelCopy('stream-demo','Чат по сети')
                document.querySelector('#includeUsage').click()
                document.querySelector('#probe').click()
                true
                """)
            try await check("document.querySelectorAll('#probeResult .ok').length===3")
            let picture=WKSnapshotConfiguration()
            picture.snapshotWidth=920
            let modelSnap=try await app.web.takeSnapshot(configuration:picture)
            if let tiff=modelSnap.tiffRepresentation,let rep=NSBitmapImageRep(data:tiff),let png=rep.representation(using:.png,properties:[:]){
                try png.write(to:URL(fileURLWithPath:FileManager.default.currentDirectoryPath+"/dist/flux-models.png"))
            }
            _ = try await js("document.querySelector('#saveProfile').click();true")
            try await check("!document.querySelector('#routesForm').hidden")
            for name in ["auto-demo","agent-demo"] {
                _ = try await js("document.querySelector('#editModels').click();modelCopy('"+name+"','"+name+"');document.querySelector('#saveProfile').click();true")
                try await check("!document.querySelector('#routesForm').hidden && document.querySelector('#notice').textContent.includes('"+name+"')")
            }
            _ = try await js("""
                var scope=document.querySelector('#routeScope')
                scope.value='pane'
                scope.dispatchEvent(new Event('change'))
                for(const role of ['chat','auto','agent']){
                    const s=document.querySelector('#route-'+role)
                    s.value=Array.from(s.options).find(o=>o.text.includes((role==='chat'?'stream':role)+'-demo')).value
                }
                document.querySelector('#routesForm .primary').click()
                true
                """)
            try await check("!document.querySelector('#prefs').open && document.querySelector('#profile').textContent.includes('stream-demo')")
            _ = try await js("agentTask('test-stream');true")
            try await check("document.querySelector('.stream-answer')?.textContent.includes('Поток начался')")
            try await check("document.querySelector('#messages').textContent.includes('и завершён') && document.querySelector('#messages').textContent.includes('$0.00042')")
            _ = try await js("agentTask('slow-stream');true")
            try await check("document.querySelector('.stream-answer')?.textContent.includes('Поток начался')")
            _ = try await js("document.querySelector('#send').click();true")
            try await check("!document.querySelector('.stream-answer') && document.querySelector('#send').title==='Отправить'")
            _ = try await js("""
                document.querySelector('#agent').click()
                agentTask('agent-routing')
                true
                """)
            try await check("document.querySelector('#messages').textContent.includes('agent-routing-ok')")
            try await checkMCP(app)
            _ = try await js("""
                document.querySelector('#agent').click()
                var mac=document.querySelector('#mac');if(!mac.checked)mac.click()
                var ta=document.querySelector('.selected .editor-ta')
                ta.value='echo auto-routing'
                ta.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}))
                true
                """)
            try await check("document.querySelector('#messages').textContent.includes('auto-routing-ok')")
            _ = try await js("document.querySelector('#settings').click();document.querySelector('#statsTab').click();true")
            try await check("document.querySelectorAll('.stats-card').length===3")
            _ = try await js("document.querySelector('#prefs .heading button').click();true")
            print("PASS model profiles, diagnostics, streaming, cancellation, per-pane chat/agent/auto roles and statistics")
            let workspaceSnap=try await app.web.takeSnapshot(configuration: WKSnapshotConfiguration())
            if let tiff=workspaceSnap.tiffRepresentation,let rep=NSBitmapImageRep(data:tiff),let png=rep.representation(using:.png,properties:[:]){
                try png.write(to:URL(fileURLWithPath:FileManager.default.currentDirectoryPath+"/dist/flux-workspace.png"))
            }
            _ = try await js("document.querySelector('#viewmode').click();true")
            try await check("document.querySelector('.selected .flux-root').hidden")
            try await Task.sleep(nanoseconds:300_000_000)
            guard let saved=UserDefaults.standard.string(forKey:app.layoutKey),saved.contains("/private/tmp"),!saved.contains("pane-unique"),!saved.contains("agent-done")
                else {throw Failure("Invalid layout snapshot")}
            _ = try await js("document.querySelector('#sshButton').click();document.querySelector('#sshImport').click();true")
            try await check("document.querySelectorAll('#aliasList input').length===1 && document.querySelector('#aliasList input').value==='loopback-managed'")
            _ = try await js("document.querySelector('#sshAliases .primary').click();true")
            try await check("document.querySelector('#sshList .space-open') && !document.querySelector('#sshHome').hidden")
            _ = try await js("""
                document.querySelector('#sshList [title="Изменить сервер"]').click()
                var edit=document.querySelector('#sshEdit')
                edit.elements.namedItem('group').value='Разработка'
                edit.elements.namedItem('name').value='Тестовый сервер'
                edit.elements.namedItem('bash').checked=true
                edit.querySelector('.primary').click()
                true
                """)
            try await check("document.querySelector('#sshList').textContent.includes('Разработка') && document.querySelector('#sshList').textContent.includes('Тестовый сервер')")
            let sshPicture=WKSnapshotConfiguration()
            sshPicture.snapshotWidth=920
            let sshSnap=try await app.web.takeSnapshot(configuration:sshPicture)
            if let tiff=sshSnap.tiffRepresentation,let rep=NSBitmapImageRep(data:tiff),let png=rep.representation(using:.png,properties:[:]){
                try png.write(to:URL(fileURLWithPath:FileManager.default.currentDirectoryPath+"/dist/flux-ssh.png"))
            }
            _ = try await js("document.querySelector('#sshList .space-open').click();true")
            try await check("document.querySelector('#status').textContent.includes('Метки оболочки')")
            try await typeCommand("cd /private/tmp && false")
            try await check("document.querySelector('#messages').textContent.includes('managed-analysis-ok')")
            try await check("document.querySelector('#dir').textContent.includes('loopback-managed · /private/tmp')")
            try await typeCommand("drop-test")
            try await check("document.querySelector('.selected .ssh-banner.offline button')")
            _ = try await js("document.querySelector('.selected .ssh-banner button').click();true")
            try await check("document.querySelector('#sshConfirm').open && document.querySelector('.selected .offline')")
            _ = try await js("document.querySelector('#sshConfirm .primary').click();true")
            try await check("document.querySelector('#status').textContent.includes('Метки оболочки') && !document.querySelector('.selected .offline')")
            _ = try await js("""
                document.querySelector('#sshButton').click()
                document.querySelector('#sshNew').click()
                var fresh=document.querySelector('#sshEdit')
                fresh.elements.namedItem('name').value='Пассивный режим'
                fresh.elements.namedItem('host').value='-oProxyCommand=invalid'
                fresh.querySelector('.primary').click()
                true
                """)
            try await check("document.querySelector('#sshError').textContent.includes('адрес')")
            _ = try await js("""
                fresh.elements.namedItem('host').value='loopback-managed'
                fresh.querySelector('.primary').click()
                true
                """)
            try await check("!document.querySelector('#sshHome').hidden && document.querySelectorAll('#sshList .space-open').length===2")
            _ = try await js("""
                document.querySelector('#sshSearch').value='Пассивный'
                document.querySelector('#sshSearch').dispatchEvent(new Event('input'))
                document.querySelector('#sshPlacement').value='x'
                document.querySelector('#sshList .space-open').click()
                true
                """)
            try await check("document.querySelector('#dir').textContent.includes('loopback-managed · /srv/test') && document.querySelectorAll('.managed').length===2")
            try await typeCommand("echo passive-test")
            try await check("document.querySelector('#messages').textContent.includes('passive-analysis-ok')")
            _ = try await js("window.shortcut(1);document.querySelector('#close .primary').click();true")
            try await check("document.querySelectorAll('.managed').length===1 && document.querySelector('#status').textContent.includes('Метки оболочки')")
            _ = try await js("window.shortcut(19);wf('#wfNew').click();wf('#wfName').value='Проверка серверов';wf('#wfSource').value='echo {{word}}';document.querySelectorAll('.wf-targets input').forEach(b=>{if(b.value!=='mac')b.click()});wf('#wfSave').click()")
            try await check("wf('.wf-info').textContent==='Сохранено'")
            let flowPicture=WKSnapshotConfiguration()
            flowPicture.snapshotWidth=920
            let flowShot=try await app.web.takeSnapshot(configuration:flowPicture)
            if let tiff=flowShot.tiffRepresentation,let rep=NSBitmapImageRep(data:tiff),let png=rep.representation(using:.png,properties:[:]){
                try png.write(to:URL(fileURLWithPath:"dist/flux-automation.png"))
            }
            _ = try await js("wf('#wfRun').click();wf('#flowPopup input').value='workflow-ok';wf('#wfConfirm').click()")
            try await check("wf('.wf-state')?.textContent==='Успешно'&&document.querySelectorAll('.wf-card').length===2&&Array.from(document.querySelectorAll('.wf-card pre')).every(p=>p.textContent.includes('workflow-ssh-ok'))")
            _ = try await js("wf('#automation').close()")
            print("PASS workflow on two OpenSSH profiles")
            _ = try await js("window.shortcut(20);wf('#monAll').click()")
            try await check("document.querySelectorAll('.mon-host').length===2&&Array.from(document.querySelectorAll('.mon-host')).every(b=>b.textContent.includes('RAM 75%'))")
            try await check("wf('.mon-detail').textContent.includes('web.service')&&wf('.mon-detail').textContent.includes('api')")
            _ = try await js("wf('#monRefresh').click()")
            try await check("wf('.mon-card').title.includes('2 замер')")
            _ = try await js("wf('#monSettings').click();wf('#monDialog input').value='72';wf('#monDialog .primary').click()")
            try await check("!wf('#monDialog').open&&wf('.mon-detail').textContent.includes('CPU')")
            let monPic=WKSnapshotConfiguration()
            monPic.snapshotWidth=920
            let monShot=try await app.web.takeSnapshot(configuration:monPic)
            if let tiff=monShot.tiffRepresentation,let rep=NSBitmapImageRep(data:tiff),let png=rep.representation(using:.png,properties:[:]){
                try png.write(to:URL(fileURLWithPath:"dist/flux-monitor.png"))
            }
            _ = try await js("wf('.mon-tabs button:nth-child(2)').click()")
            try await check("wf('.mon-detail').textContent.includes('unhealthy')")
            _ = try await js("wf('.mon-tabs button:nth-child(3)').click();wf('.mon-detail button').click()")
            try await check("wf('#monOutput')?.textContent.includes('monitor-line-2')&&!wf('#monOutput').textContent.includes('sensitive-fixture')")
            _ = try await js("wf('#monAI').click()")
            try await check("!wf('#monDialog textarea').value.includes('monitor-line')")
            _ = try await js("wf('#monDialog>button:not(.primary)').click();wf('#monDialog .primary').click()")
            try await check("wf('#monDialog pre').textContent.includes('monitor-ai-ok')")
            _ = try await js("wf('#monDialog').close();wf('.mon-tabs button:last-child').click();wf('#monAll').click();wf('#monClose').click()")
            _ = try await js("window.shortcut(20);Array.from(document.querySelectorAll('.mon-host')).find(b=>b.textContent.includes('Пассивный')).click();wf('#monSSH').click()")
            try await check("!wf('#monitor').open&&wf('#dir').textContent.includes('loopback-managed · /srv/test')&&document.querySelectorAll('.managed').length===2")
            _ = try await js("window.shortcut(1);wf('#close .primary').click()")
            try await check("document.querySelectorAll('.managed').length===1")
            _ = try await js("window.shortcut(20);wf('#monManage').click();wf('#infraAI').click();wf('#infraDialog .primary').click()")
            try await check("wf('#infraDialog pre')?.textContent.includes('infra-ai-ok')")
            _ = try await js("wf('#infraDialog>button:last-child').click()")
            try await check("wf('#infraConfirm')&&wf('#infraDialog pre')?.textContent==='systemctl start web.service'")
            _ = try await js("wf('#infraConfirm').click()")
            try await check("wf('#infraDialog pre')?.textContent.includes('started-fixture')")
            _ = try await js("wf('#infraDialog .primary').click()")
            try await check("wf('.ops-list')?.textContent.includes('web.service')")
            _ = try await js("var infraPage=k=>wf('.ops-side [data-page='+k+']').click();infraPage('processes')")
            try await check("wf('.ops-list strong')?.textContent==='worker'")
            _ = try await js("wf('[data-sort=ram]').click()")
            try await check("wf('.ops-list strong')?.textContent==='example'")
            for (page,expected) in [("docker","api"),("compose","example"),("packages","curl"),("users","ops"),("groups","developers")] {
                _ = try await js("infraPage('"+page+"')")
                try await check("wf('.ops-list strong')?.textContent==='"+expected+"'")
            }
            _ = try await js("infraPage('cron')")
            try await check("wf('.ops-main textarea')&&!wf('.ops-body').inert")
            _ = try await js("var cronBox=wf('.ops-main textarea');cronBox.value='0 3 * * * /opt/check';cronBox.dispatchEvent(new Event('input'));wf('.ops-main .primary').click()")
            try await check("wf('#infraDialog .diff-add')?.textContent.includes('/opt/check')")
            _ = try await js("wf('#infraDialog .row button').click();infraPage('history');wf('#infraDialog>button').click()")
            try await check("wf('.ops-main').textContent.includes('Запустить web.service')&&wf('.ops-main').textContent.includes('Успешно')")
            _ = try await js("infraPage('backup')")
            try await check("wf('.ops-main input')&&!wf('.ops-body').inert")
            _ = try await js("wf('.ops-main input').value='/etc/example.conf';wf('.ops-controls button:last-child').click()")
            try await check("wf('#infraDialog pre')?.textContent.includes('/etc/.flux-backups/')")
            _ = try await js("wf('#infraDialog .row button').click();infraPage('services')")
            try await check("wf('.ops-list')?.textContent.includes('web.service')")
            let infraPic=WKSnapshotConfiguration()
            infraPic.snapshotWidth=920
            let infraShot=try await app.web.takeSnapshot(configuration:infraPic)
            if let tiff=infraShot.tiffRepresentation,let rep=NSBitmapImageRep(data:tiff),let png=rep.representation(using:.png,properties:[:]){
                try png.write(to:URL(fileURLWithPath:"dist/flux-infra.png"))
            }
            _ = try await js("wf('#infraClose').click()")
            print("PASS infrastructure monitoring handoff, AI, confirmed mock action, inventories, sorting, cron diff, backup preview and audit")
            _ = try await js("window.shortcut(22);wf('#gitHost').selectedIndex=1;wf('#gitHost').onchange();wf('#gitDir').value="+gitLiteral+"+'-ssh';wf('#gitOpen').click()")
            try await check("wf('.git-bar strong').textContent.includes('origin/main')&&!wf('.git-area').inert")
            _ = try await js("wf('.git-tabs button:nth-child(3)').click()")
            try await check("wf('[data-git=create]')&&!wf('.git-area').inert")
            _ = try await js("wf('.git-actions input').value='ui/demo';wf('[data-git=create]').click()")
            try await check("wf('#gitReview[open] #gitConfirm')")
            _ = try await js("wf('#gitConfirm').click()")
            try await check("wf('.git-bar strong').textContent.includes('ui/demo')&&!wf('.git-area').inert&&wf('.git-rows').textContent.includes('ui/demo')")
            _ = try await js("wf('#gitReview').close();wf('#gitClose').click()")
            print("PASS Git status and confirmed branch creation over OpenSSH in disposable clone")
            print("PASS monitoring direct SSH tab")
            print("PASS monitoring two SSH profiles, graphs, alerts, Docker, services, log stream and AI review")

            print("PASS SSH profile validation, manual creation, search, passive prompt analysis in split pane")
            print("PASS SSH alias include/import, editing, OpenSSH, remote Bash status, autoanalysis and confirmed reconnect")
            _ = try await js("document.querySelectorAll('nav>button:not([hidden])')[1].click();true")
            try await check("document.querySelector('.branch.y>.pane:first-child.selected')")
            try await Task.sleep(nanoseconds:200_000_000)
            _ = try await js("window.shortcut(23);true")
            try await check("wf('#memNew')&&!wf('.mem-body').inert")
            _ = try await js("wf('#memHost').value='';wf('#memRoot').value="+gitLiteral+";wf('#memName').value='Demo · Flux';wf('#memCreate').click()")
            try await check("wf('#memIndex')&&!wf('.mem-body').inert")
            _ = try await js("wf('#memProvider').selectedIndex=1;wf('#memProvider').onchange();wf('#memModel').value='local-vector';wf('#memIndex').click()")
            try await check("wf('#memoryReview[open] pre')?.textContent.includes('combined')")
            _ = try await js("wf('#memConfirm').click()")
            try await check("wf('#memSemantic')&&!wf('.mem-body').inert")
            _ = try await js("wf('#memQuery').value='поиск по смыслу';wf('#memSemantic').click()")
            try await check("wf('#memoryReview[open] #memConfirm')")
            _ = try await js("wf('#memConfirm').click()")
            try await check("wf('.mem-results pre')?.textContent.includes('combined')&&!wf('.mem-body').inert")
            _ = try await js("wf('.mem-tabs button:nth-child(4)').click()")
            try await check("wf('#memSave')&&!wf('.mem-body').inert")
            _ = try await js("wf('.mem-main textarea').value='always-explain';wf('#memSave').click()")
            try await check("wf('.mem-foot').textContent.includes('сохранены')")
            _ = try await js("wf('.mem-tabs button:nth-child(3)').click()")
            try await check("wf('#memNote')&&!wf('.mem-body').inert")
            _ = try await js("wf('#memNote').click();wf('#memoryReview input').value='Решение';wf('#memoryReview textarea').value='prefer-queue';wf('#memConfirm').click()")
            try await check("wf('.mem-card pre')?.textContent.includes('prefer-queue')&&!wf('.mem-body').inert")
            _ = try await js("wf('#memBind').click();true")
            try await check("!wf('#memory').open&&!wf('.mem-body').inert")
            _ = try await js("if(wf('#agent').checked)wf('#agent').click();agentTask('explain-project')")
            try await check("wf('#memoryReview[open] pre')?.textContent.includes('explain-project')")
            _ = try await js("wf('#memConfirm').click()")
            try await check("wf('#memoryReview[open] textarea')?.value.includes('combined')")
            _ = try await js("wf('#memConfirm').click()")
            try await check("wf('#messages').textContent.includes('project-memory-ok')")
            _ = try await js("wf('#memoryBadge').click()")
            try await check("wf('#memNew')&&!wf('.mem-body').inert")
            _ = try await js("wf('#memNew').click()")
            try await check("wf('#memHost')&&!wf('.mem-body').inert")
            _ = try await js("wf('#memHost').selectedIndex=1;wf('#memRoot').value="+gitLiteral+"+'-ssh';wf('#memName').value='Demo · SSH';wf('#memCreate').click()")
            try await check("wf('#memIndex')&&!wf('.mem-body').inert")
            _ = try await js("wf('#memIndex').click()")
            try await check("wf('.mem-results pre')?.textContent.includes('main')&&!wf('.mem-body').inert")
            let memPic=WKSnapshotConfiguration()
            memPic.snapshotWidth=920
            let memShot=try await app.web.takeSnapshot(configuration:memPic)
            if let tiff=memShot.tiffRepresentation,let rep=NSBitmapImageRep(data:tiff),let png=rep.representation(using:.png,properties:[:]){
                try png.write(to:URL(fileURLWithPath:"dist/flux-memory.png"))
            }
            _ = try await js("wf('.mem-tabs button:nth-child(3)').click()")
            try await check("wf('#memNote')&&!wf('.mem-body').inert&&!wf('.mem-main').textContent.includes('prefer-queue')")
            _ = try await js("wf('#memClose').click()")
            print("PASS local and OpenSSH indexes, OpenAI vector search, rules, notes, context review and project chat")
            _ = try await js("window.shortcut(25);true")
            try await check("wf('#lookTheme')?.value==='dark'")
            _ = try await js("""
              var lookSet=(s,v)=>{wf(s).value=v;wf(s).dispatchEvent(new Event('input'));wf(s).dispatchEvent(new Event('change'))}
              lookSet('#lookScope',wf('#spaces span').textContent)
              wf('#lookOverride').click()
              lookSet('#lookTheme','light')
              lookSet('#look-size','15')
              lookSet('#look-opacity','93')
              wf('.look-side button:nth-child(4)').click()
              lookSet('#lookSeconds','1')
              wf('.look-side button:nth-child(3)').click()
              lookSet('.look-key label:nth-of-type(2) select','Q')
              wf('#lookSave').click();true
            """)
            try await check("wf('.look-warn')?.textContent.includes('зарезервировано')")
            _ = try await js("lookSet('.look-key label:nth-of-type(2) select','B');wf('#lookSave').click();true")
            try await check("!wf('#appearance').open&&document.documentElement.hasAttribute('data-light')&&getComputedStyle(wf('.selected .editor-ta')).fontSize==='15px'")
            guard app.bindings.first?.keyEquivalent=="b",abs(app.window.alphaValue-0.93)<0.001 else {throw Failure("Native preferences not applied")}
            _ = try await js("wf('#lookButton').click();lookSet('#lookScope',wf('#spaces span').textContent);wf('.look-side button:nth-child(2)').click();true")
            try await check("document.querySelectorAll('.look-colors input').length===20")
            let lookPic=WKSnapshotConfiguration()
            lookPic.snapshotWidth=1060
            let lookShot=try await app.web.takeSnapshot(configuration:lookPic)
            if let tiff=lookShot.tiffRepresentation,let rep=NSBitmapImageRep(data:tiff),let png=rep.representation(using:.png,properties:[:]){
                try png.write(to:URL(fileURLWithPath:"dist/flux-appearance.png"))
            }
            _ = try await js("wf('#lookCancel').click();true")
            print("PASS light workspace, palette, font size, window opacity, shortcut conflict and native menu update")
            try await checkReleaseCenter(app)
            app.endRelease()
            guard UserDefaults.standard.synchronize() else {throw Failure("Layout save failed")}
            print("PASS independent panes and workspace switching")
            if ProcessInfo.processInfo.environment["FLUX_TEST_AI"] == "1" {
                let base="http://127.0.0.1:21567/v1"
                let list = try await app.api.request(["op":"models","base":base,"token":""]) as! [String]
                guard list.contains("qwen3-vl:4b") else {throw Failure("No qwen3-vl:4b")}
                let answer = try await app.api.request(["op":"chat","base":base,"token":"","model":"qwen3-vl:4b","messages":[["role":"user","content":"Reply with just OK"]]])
                print("PASS Ollama:",answer)
            }
            app.shells.removeAll()
            exit(0)
        } catch {
            print(error,app.shells.count)
            app.shells.removeAll()
            exit(1)
        }
    }
}
