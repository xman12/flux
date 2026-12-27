import Cocoa
import WebKit

@MainActor func runChecks(_ app:App){
    Task { @MainActor in
        @MainActor func js(_ text:String) async throws {
            _=try await app.web.evaluateJavaScript(text+";true")
        }
        @MainActor func wait(_ expr:String)async throws{
            for _ in 0..<120{
                if try await app.web.evaluateJavaScript("Boolean("+expr+")") as? Bool==true{return}
                try await Task.sleep(nanoseconds:50000000)
            }
            throw Failure("Timeout "+expr)
        }
        var result:Int32=0
        do{
            try await wait("document.querySelector('.selected .pane-path')?.title.startsWith('/')")
            try await js("""
              window.q=s=>document.querySelector(s)
              window.submitAudit=text=>{
                const box=q('.selected .editor-ta')
                box.value=text
                box.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}))
              }
              for(const key of ['mac','manual','live']){
                if(q('#'+key).checked)throw Error('Default enabled')
                q('#'+key).click()
                if(!q('#'+key).checked)throw Error('Opt-in failed')
                q('#'+key).click()
              }
              submitAudit('echo isolated-off-$((10+3))')
            """)
            try await wait("q('.selected .block.done .block-static')?.textContent.includes('isolated-off-13')")
            try await Task.sleep(nanoseconds:800000000)
            try await js("window.shortcut(0)")
            try await wait("document.querySelectorAll('.pane').length===2&&q('.selected .pane-path').title.startsWith('/')")
            try await js("submitAudit('echo isolated-new-$((20+4))')")
            try await wait("q('.selected .block.done .block-static')?.textContent.includes('isolated-new-24')")
            try await Task.sleep(nanoseconds:1000000000)
            try await wait("['live','mac','manual'].every(id=>!q('#'+id).checked)&&!q('#messages').textContent.includes('local-audit-response')")
            try await js("q('#mac').click();submitAudit('echo allowed-$((30+5))')")
            try await wait("q('#messages').textContent.includes('local-audit-response')")
            try await js("submitAudit('seq 1 15000; echo large-$((60+7)); false')")
            try await wait("q('#messages').textContent.includes('large-output-ok')")
            try await js("q('#mac').click();q('#splitRight').click()")
            try await wait("document.querySelectorAll('.pane').length===3&&q('.selected .pane-path').title.startsWith('/')")
            try await wait("['live','mac','manual'].every(id=>!q('#'+id).checked)")
            print("PASS opt-out across tabs and split panes, explicit opt-in and large failed command")
        }catch{result=1;print(error)}
        app.shells.values.forEach{$0.stop()}
        app.endRelease()
        let defaults=UserDefaults.standard
        for key in defaults.dictionaryRepresentation().keys where key.hasPrefix(app.layoutKey){defaults.removeObject(forKey:key)}
        defaults.synchronize()
        exit(result)
    }
}
