import Foundation
import Security
import CryptoKit

extension App {
    #if TESTING
    private static let temporaryKey=SymmetricKey(size:.bits256)
    #endif
    private func snapshotKey(create:Bool)throws->SymmetricKey{
        #if TESTING
        return Self.temporaryKey
        #else
        let query:Object=[kSecClass as String:kSecClassGenericPassword,
                          kSecAttrService as String:"local.flux.terminal.snapshots",
                          kSecAttrAccount as String:"settings-v1"]
        var read=query,result:CFTypeRef?
        read[kSecReturnData as String]=true
        let status=SecItemCopyMatching(read as CFDictionary,&result)
        if status==errSecSuccess,let data=result as? Data,data.count==32{return SymmetricKey(data:data)}
        if status==errSecItemNotFound && create{
            let key=SymmetricKey(size:.bits256)
            var add=query
            add[kSecValueData as String]=key.withUnsafeBytes{Data($0)}
            add[kSecAttrAccessible as String]=kSecAttrAccessibleWhenUnlockedThisDeviceOnly
            if SecItemAdd(add as CFDictionary,nil)==errSecSuccess{return key}
        }
        throw Failure("Недоступен ключ резервных копий в Связке ключей этого Mac.")
        #endif
    }
    func sealSnapshot(_ data:Data)throws->Data{
        guard let sealed=try AES.GCM.seal(data,using:snapshotKey(create:true)).combined else{throw Failure("Ошибка шифрования настроек.")}
        return sealed
    }
    func readSnapshot(_ data:Data,encrypted:Bool)throws->Object{
        let plain=encrypted ? try AES.GCM.open(AES.GCM.SealedBox(combined:data),using:snapshotKey(create:false)):data
        guard var settings=try PropertyListSerialization.propertyList(from:plain,format:nil) as? Object else{throw Failure("Неверный формат копии.")}
        for (key,field) in [(layoutKey,"spaces"),(mcpKey,"servers"),(layoutKey+".workflows","items")]{
            guard let raw=settings[key] as? String else{continue}
            guard var object=try JSONSerialization.jsonObject(with:Data(raw.utf8)) as? Object,
                  var items=object[field] as? [Object] else{throw Failure("Не удалось проверить разрешения в копии.")}
            for i in items.indices{
                if field=="items"{
                    if var rule=items[i]["rule"] as? Object{rule["paused"]=true;items[i]["rule"]=rule}
                }else if field=="servers"{items[i]["grants"]=[Object]()}
                else{items[i].removeValue(forKey:"grants")}
            }
            object[field]=items
            settings[key]=String(decoding:try JSONSerialization.data(withJSONObject:object),as:UTF8.self)
        }
        return settings
    }
}
