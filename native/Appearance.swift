import Cocoa
import UserNotifications
import UniformTypeIdentifiers

extension App {
    var appearanceKey:String { layoutKey+".appearance.v1" }
    func appearanceInfo() -> Object {
        let fonts=NSFontManager.shared.availableFontFamilies.filter { family in
            NSFont(name:family,size:13)?.isFixedPitch == true
        }
        let items=bindings.map { item -> Object in
            let flags=item.keyEquivalentModifierMask
            let prefix=(flags.contains(.option) ? "⌥" : "")+(flags.contains(.shift) ? "⇧" : "")
            return ["title":item.title,"key":prefix+"⌘"+item.keyEquivalent.uppercased()]
        }
        return ["fonts":fonts,"actions":items,"saved":UserDefaults.standard.string(forKey:appearanceKey) ?? ""]
    }
    func applyAppearance(_ body:Object) throws {
        guard let keys=body["keys"] as? [String], keys.count==bindings.count,
              let opacity=body["opacity"] as? Int,(65...100).contains(opacity),
              let light=body["light"] as? Bool else {throw Failure("Проверьте параметры окна.")}
        var used:Set<String>=["⌘Q","⌘X","⌘C","⌘V","⌘Z","⇧⌘Z","⌘A","⌘H","⌘M","⌥⌘H","⌥⌘Q"]
        for key in keys where !key.isEmpty {
            guard key.range(of:"^⌥?⇧?⌘[A-Z0-9,=./;'-]$",options:.regularExpression) != nil || ["⌥⌘[","⌥⌘]","⌘[","⌘]","⇧⌘[","⇧⌘]","⌥⇧⌘[","⌥⇧⌘]"].contains(key), used.insert(key).inserted else {throw Failure("Проверьте сочетания клавиш.")}
        }
        for (item,key) in zip(bindings,keys) {
            var flags:NSEvent.ModifierFlags=[.command]
            if key.contains("⌥"){flags.insert(.option)}
            if key.contains("⇧"){flags.insert(.shift)}
            item.keyEquivalent=String(key.suffix(1)).lowercased()
            item.keyEquivalentModifierMask=flags
        }
        window.alphaValue=CGFloat(opacity)/100
        window.appearance=NSAppearance(named:light ? .aqua : .darkAqua)
    }
    func exchangeAppearance(_ exporting:Bool,_ text:String) throws -> String {
        if exporting {
            let panel=NSSavePanel()
            panel.allowedContentTypes=[.json]
            panel.nameFieldStringValue="Flux-personalization.json"
            guard panel.runModal() == .OK,let url=panel.url else {return ""}
            try Data(text.utf8).write(to:url,options:.atomic)
            return "OK"
        }
        let panel=NSOpenPanel()
        panel.allowedContentTypes=[.json]
        panel.allowsMultipleSelection=false
        guard panel.runModal() == .OK,let url=panel.url else {return ""}
        let info=try url.resourceValues(forKeys:[.fileSizeKey,.isRegularFileKey])
        guard info.isRegularFile==true,let size=info.fileSize,size>0,size<=512000 else {throw Failure("Нужен JSON до 512 КБ.")}
        return try String(contentsOf:url,encoding:.utf8)
    }
    func commandNotice(_ body:Object) {
        if let tone=body["tone"] as? String,["Basso","Glass","Ping","Pop"].contains(tone){
            NSSound(named:NSSound.Name(tone))?.play()
        }
        guard body["notify"] as? Bool==true,!NSApp.isActive else {return}
        NSApp.requestUserAttention(.informationalRequest)
        if body["system"] as? Bool==true {
            let notice=UNMutableNotificationContent()
            notice.title="Flux"
            notice.body=String((body["text"] as? String ?? "").prefix(200))
            UNUserNotificationCenter.current().add(UNNotificationRequest(identifier:UUID().uuidString,content:notice,trigger:nil))
        }
    }
}
