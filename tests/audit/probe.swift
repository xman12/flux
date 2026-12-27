import Cocoa
import WebKit

@MainActor func runChecks(_ app:App) {
    Task { @MainActor in
        let now={ProcessInfo.processInfo.systemUptime}
        let start=Double(ProcessInfo.processInfo.environment["FLUX_PROBE_START"] ?? "") ?? now()
        @MainActor func js(_ expr:String)async throws->String{
            try await app.web.evaluateJavaScript("String("+expr+")") as! String
        }
        @MainActor func wait(_ expr:String)async throws{
            let deadline=now()+15
            while now()<deadline{
                if try await js("Boolean("+expr+")")=="true"{return}
                try await Task.sleep(nanoseconds:2_000_000)
            }
            throw Failure("Timeout: "+expr)
        }
        @MainActor func ms(_ t:Double)->String{String(format:"%.2f",(now()-t)*1000)}
        @MainActor func memory(_ label:String){
            var info=mach_task_basic_info()
            var n=mach_msg_type_number_t(MemoryLayout.size(ofValue:info)/4)
            let code=withUnsafeMutablePointer(to:&info){ptr in
                ptr.withMemoryRebound(to:integer_t.self,capacity:Int(n)){task_info(mach_task_self_,task_flavor_t(MACH_TASK_BASIC_INFO),$0,&n)}
            }
            if code==KERN_SUCCESS{print("rssMiB",label,Double(info.resident_size)/1048576,"pty",app.shells.count)}
        }
        @MainActor func photo(_ name:String) async throws{
            let cfg=WKSnapshotConfiguration()
            let shot=try await app.web.takeSnapshot(configuration:cfg)
            if let tiff=shot.tiffRepresentation,let rep=NSBitmapImageRep(data:tiff),let png=rep.representation(using:.png,properties:[:]){
                try png.write(to:URL(fileURLWithPath:"../"+name+".png"))
            }
        }
        @MainActor func finish(_ code:Int32)->Never{
            app.shells.values.forEach{$0.stop()}
            app.endRelease()
            let d=UserDefaults.standard
            for key in d.dictionaryRepresentation().keys where key.hasPrefix(app.layoutKey){d.removeObject(forKey:key)}
            d.synchronize();exit(code)
        }
        do{
            try await wait("document.querySelector('.selected .pane-path')?.title.startsWith('/') && window.__fluxDebug && JSON.parse(window.__fluxDebug()).phase==='idle'")
            let first=app.shells.values.first!
            first.input("echo flux-ready\r")
            try await wait("document.querySelector('.block.done .block-static')?.textContent.includes('flux-ready')")
            print("readyMs",ms(start))
            if ProcessInfo.processInfo.environment["FLUX_SHORT"]=="1"{finish(0)}
            _=try await app.web.evaluateJavaScript("window.q=s=>document.querySelector(s);window.qa=s=>Array.from(document.querySelectorAll(s));true")
            let cpu=clock(),idle=now()
            try await Task.sleep(nanoseconds:2_000_000_000)
            print("idleCPUpercent",100*Double(clock()-cpu)/Double(CLOCKS_PER_SEC)/(now()-idle))
            memory("one")
            print("initialFlags",try await js("JSON.stringify(['live','mac','manual'].map(id=>q('#'+id).checked))"))
            _=try await js("(['mac','manual','live'].forEach(id=>{if(q('#'+id).checked)q('#'+id).click()}),true)")
            print("offFlags",try await js("JSON.stringify(['live','mac','manual'].map(id=>q('#'+id).checked))"))
            for width in [1240,980,900,820,780]{
                app.window.setContentSize(NSSize(width:width,height:width==780 ? 480 : 790))
                try await Task.sleep(nanoseconds:350_000_000)
                print("layout",try await js("JSON.stringify({width:innerWidth,height:innerHeight,nav:q('nav').clientWidth,header:q('header').scrollWidth,offscreen:qa('header>button').filter(b=>b.getBoundingClientRect().right>innerWidth).map(b=>b.id),composer:q('#send').getBoundingClientRect().bottom,unnamed:qa('button').filter(b=>b.offsetWidth&&!b.textContent.trim()&&!b.title&&!b.ariaLabel).map(b=>b.id||b.className)})"))
                try await wait("q('nav').clientWidth>=100 && q('header').scrollWidth<=innerWidth && q('#send').getBoundingClientRect().bottom<=q('aside').getBoundingClientRect().bottom")
                if width==1240||width==780{try await photo("window-"+String(width))}
                if width==780{
                    _=try await js("window.shortcut(24)")
                    try await wait("q('#journal').open")
                    try await Task.sleep(nanoseconds:250_000_000)
                    try await photo("journal-small")
                    _=try await js("q('#journalClose').click()")
                }
            }
            app.window.setContentSize(NSSize(width:1240,height:790))
            try await Task.sleep(nanoseconds:300_000_000)
            var lat=[Double]()
            for i in 0..<120{
                let t=now()
                first.input("echo tiny-\(i)-done\r")
                try await wait("qa('.block.done .block-static').at(-1)?.textContent.includes('tiny-\(i)-done')")
                lat.append((now()-t)*1000)
            }
            lat.sort()
            print("tinyMs",lat.count,"p50",lat[59],"p95",lat[113],"max",lat.last!,"blocks",try await js("qa('.block.done').length"))
            for count in [500,3000,15000]{
                let t=now()
                first.input("seq 1 \(count); echo END-\(count)\r")
                try await wait("qa('.block.done .block-cmd').at(-1)?.textContent.includes('END-\(count)')")
                try await wait("qa('.block.done .block-static').at(-1).textContent.includes('END-\(count)')")
                print("bulk",count,ms(t),try await js("JSON.stringify({display:qa('.block.done .block-static').at(-1).textContent.slice(-45),more:qa('.block.done').at(-1).querySelector('.block-more')?.textContent})"))
                _=try await js("q('#history').click()")
                try await wait("q('#blocks pre').textContent.includes('END-\(count)')")
                print("historyTail",try await js("JSON.stringify(q('#blocks pre').textContent.slice(-50))"))
                _=try await js("q('#history').click()")
            }
            first.input("echo stable-after-load\r")
            try await wait("qa('.block.done .block-static').at(-1)?.textContent.includes('stable-after-load')")
            memory("after-output")
            for n in [1000,2000,4000,8000]{
                let t=now()
                first.input("printf '%0\(n)d' 1; echo length-\(n)\r")
                try await wait("qa('.block.done .block-cmd').at(-1)?.textContent.includes('length-\(n)')")
                print("longLineMs",n,ms(t))
            }
            memory("before-tabs")
            let opened=now()
            for i in 2...8{
                _=try await js("window.shortcut(0)")
                try await wait("qa('.pane').length===\(i)&&q('.selected .pane-path').title.startsWith('/')")
            }
            print("openSevenMs",ms(opened))
            try await Task.sleep(nanoseconds:500_000_000)
            memory("eight")
            print("newFlags",try await js("JSON.stringify(['live','mac','manual'].map(id=>q('#'+id).checked))"))
            for n in (1...7).reversed(){
                _=try await js("(window.shortcut(1),q('#close .primary').click(),true)")
                try await wait("qa('.pane').length===\(n)")
            }
            try await Task.sleep(nanoseconds:800_000_000)
            memory("after-close")
            print("oldFlags",try await js("JSON.stringify(['live','mac','manual'].map(id=>q('#'+id).checked))"))
            for cycle in 1...3{
                for _ in 1...8{
                    _=try await js("window.shortcut(0)")
                    try await wait("qa('.pane').length===2&&q('.selected .pane-path').title.startsWith('/')")
                    _=try await js("(window.shortcut(1),q('#close .primary').click(),true)")
                    try await wait("qa('.pane').length===1")
                }
                try await Task.sleep(nanoseconds:500_000_000)
                memory("cycle-"+String(cycle))
            }
            print("uiErrors",UserDefaults.standard.stringArray(forKey:app.rel+"log")?.filter{$0.contains("Ошибка")}.count ?? 0)
            finish(0)
        }catch{print("PROBE ERROR",error);finish(1)}
    }
}
