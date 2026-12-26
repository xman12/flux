import Cocoa
import WebKit

@MainActor func runChecks(_ app:App) {
    Task { @MainActor in
        do {
            func js(_ script:String) async throws -> String {
                try await app.web.evaluateJavaScript(script) as? String ?? ""
            }
            func check(_ expression:String) async throws {
                for _ in 0..<90 {
                    if try await js("String(Boolean("+expression+"))") == "true" {return}
                    try await Task.sleep(nanoseconds:100_000_000)
                }
                print(try await js("JSON.stringify(['#destination','#runError','#status','#manualStatus'].map(s=>document.querySelector(s)?.textContent))+' MSG:'+(document.querySelector('#messages')?.textContent||'').slice(-700)+' JSERR:'+(window.__jsError||'none')"))
                throw Failure("UI timeout: "+expression)
            }
            try await check("document.querySelector('#dir')?.textContent.includes('/')")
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
                    document.querySelector('.xterm textarea').dispatchEvent(e)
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
                _ = try await js("""
                    window.typeCommand=async command=>{
                        for(const ch of command){
                            pasteInput(ch)
                            await new Promise(resolve=>setTimeout(resolve,25))
                        }
                        document.querySelector('.xterm textarea').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',code:'Enter',keyCode:13,which:13,bubbles:true,cancelable:true}))
                    }
                    void typeCommand('echo ssh-first')
                    """)
                try await check("screenEnds('loopback ➤')")
                try await check("document.querySelector('#messages').textContent.includes('checked ssh-first')")
                _ = try await js("void typeCommand('echo ssh-second')")
                try await check("document.querySelector('#messages').textContent.includes('checked ssh-second')")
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
            let snap2 = try await app.web.takeSnapshot(configuration: WKSnapshotConfiguration())
            if let tiff = snap2.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff), let png = rep.representation(using: .png, properties: [:]) {
                try png.write(to: URL(fileURLWithPath: FileManager.default.currentDirectoryPath + "/dist/flux-agent.png"))
            }
            _ = try await js("document.querySelector('#plus').click()")
            try await check("document.querySelectorAll('nav > button').length===2")
            guard app.shells.count == 2 else {throw Failure("Expected two shells")}
            print("PASS WebKit, zsh, command output and tabs")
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
