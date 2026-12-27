import Foundation
import Security

typealias Object = [String:Any]
struct Failure: LocalizedError {
    let errorDescription: String?
    init(_ message:String) { errorDescription = message }
}

final class Provider: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    private lazy var session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.httpShouldSetCookies = false
        config.timeoutIntervalForRequest = 240
        return URLSession(configuration:config, delegate:self, delegateQueue:nil)
    }()
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
    private func localHost(_ host:String) -> Bool {
        if ["localhost","127.0.0.1","[::1]","::1"].contains(host) { return true }
        let parts = host.split(separator:".",omittingEmptySubsequences:false)
        let octets = parts.compactMap { UInt8($0) }
        guard octets.count == 4, octets.map(String.init).joined(separator:".") == host else { return false }
        return octets[0] == 10 || (octets[0] == 172 && (16...31).contains(octets[1]))
            || (octets[0] == 192 && octets[1] == 168)
    }
    func endpoint(_ input:String) throws -> String {
        let base = input.trimmingCharacters(in:.whitespacesAndNewlines).replacingOccurrences(of:"/+$",with:"",options:.regularExpression)
        guard let u = URL(string:base), let host = u.host, u.user == nil, u.password == nil, u.query == nil, u.fragment == nil,
              u.scheme == "https" || (u.scheme == "http" && localHost(host))
        else { throw Failure("Для HTTP укажите localhost или частный IPv4. Для внешнего сервера нужен HTTPS.") }
        return base
    }
    func key(_ base:String, update:String? = nil) throws -> String {
        #if TESTING
        return ""
        #else
        let query:Object = [kSecClass as String:kSecClassGenericPassword,kSecAttrService as String:"local.flux.terminal",kSecAttrAccount as String:base]
        if let value = update {
            let data = [kSecValueData as String:Data(value.utf8)]
            var status = value.isEmpty ? SecItemDelete(query as CFDictionary) : SecItemUpdate(query as CFDictionary,data as CFDictionary)
            if status == errSecItemNotFound && !value.isEmpty {
                status = SecItemAdd(query.merging(data){$1} as CFDictionary,nil)
            }
            guard status == errSecSuccess || status == errSecItemNotFound else { throw Failure("Ошибка связки ключей (\(status))") }
            return value
        }
        var result:CFTypeRef?
        var read = query
        read[kSecReturnData as String] = true
        let status = SecItemCopyMatching(read as CFDictionary,&result)
        if status == errSecItemNotFound { return "" }
        guard status == errSecSuccess, let bytes = result as? Data else { throw Failure("Нет доступа к связке ключей.") }
        return String(decoding:bytes,as:UTF8.self)
        #endif
    }
    func request(_ body:Object,onChunk: (@MainActor (String)->Void)? = nil) async throws -> Any {
        let start=Date()
        let stream=body["stream"] as? Bool == true
        var first:TimeInterval?
        let base = try endpoint(body["base"] as? String ?? "")
        let chat = body["op"] as? String == "chat"
        let token = try (body["token"] as? String) ?? key(base)
        if body["op"] as? String == "embeddings" {
            guard let url=URL(string:base+"/embeddings"),let model=body["model"] as? String,!model.isEmpty,
                  let texts=body["input"] as? [String],(1...16).contains(texts.count),texts.allSatisfy({!$0.isEmpty && $0.utf8.count<=32000})
            else {throw Failure("Проверьте параметры embedding-модели.")}
            var req=URLRequest(url:url)
            req.httpMethod="POST"
            req.setValue("application/json",forHTTPHeaderField:"Content-Type")
            if !token.isEmpty {req.setValue("Bearer "+token,forHTTPHeaderField:"Authorization")}
            req.httpBody=try JSONSerialization.data(withJSONObject:["model":model,"input":texts] as Object)
            let json=try await fetch(req)
            guard let data=json["data"] as? [Object],data.count==texts.count else {throw Failure("API не вернул векторы для всех фрагментов.")}
            var vectors=Array(repeating:[Double](),count:texts.count)
            for (i,item) in data.enumerated(){
                let n=item["index"] as? Int ?? i
                guard vectors.indices.contains(n),vectors[n].isEmpty,let vector=item["embedding"] as? [Double],
                      (1...8192).contains(vector.count),vector.allSatisfy({$0.isFinite})
                else {throw Failure("Некорректный вектор от API.")}
                vectors[n]=vector
            }
            return ["vectors":vectors,"tokens":(json["usage"] as? Object)?["total_tokens"] as? Int ?? 0] as Object
        }
        guard let url = URL(string:base + (chat ? "/chat/completions" : "/models")) else { throw Failure("Некорректный адрес") }
        var request = URLRequest(url:url)
        if !chat { request.timeoutInterval = 15 }
        if !token.isEmpty { request.setValue("Bearer "+token,forHTTPHeaderField:"Authorization") }
        if chat {
            request.httpMethod = "POST"
            request.setValue("application/json",forHTTPHeaderField:"Content-Type")
            var payload:Object = ["model":body["model"] ?? "", "messages":body["messages"] ?? [],"stream":stream]
            if stream && body["includeUsage"] as? Bool == true {
                payload["stream_options"]=["include_usage":true]
            }
            if let tools = body["tools"] as? [Any], !tools.isEmpty {
                payload["tools"] = tools
                payload["tool_choice"] = "auto"
            }
            request.httpBody = try JSONSerialization.data(withJSONObject:payload)
        }
        let json:Object
        if chat && stream {
            request.setValue("text/event-stream, application/json",forHTTPHeaderField:"Accept")
            let (bytes,response)=try await session.bytes(for:request)
            let code=(response as? HTTPURLResponse)?.statusCode ?? 0
            if (200...299).contains(code) && response.mimeType?.lowercased()=="text/event-stream" {
                var decoder=ChatStream()
                var pending=Data(),total=0
                for try await byte in bytes {
                    total+=1
                    if total>16_777_216 || pending.count>2_097_152 {throw Failure("Превышен лимит потока ИИ. Сократите запрос.")}
                    if byte != 10 && byte != 13 {pending.append(byte);continue}
                    try Task.checkCancellation()
                    if pending.isEmpty {continue}
                    guard let line=String(data:pending,encoding:.utf8) else{throw Failure("Некорректный UTF-8 в потоке.")}
                    pending.removeAll(keepingCapacity:true)
                    if let chunk=try decoder.receive(line) {
                        if first == nil {first = -start.timeIntervalSinceNow}
                        await onChunk?(chunk)
                    }
                    if decoder.done {break}
                }
                if !pending.isEmpty {_ = try decoder.receive(String(decoding:pending,as:UTF8.self))}
                json=try decoder.response()
            } else {
                // Some compatible servers ignore stream=true and send one JSON response.
                var data=Data()
                for try await byte in bytes {
                    if data.count>=16_777_216 {throw Failure("Ответ API слишком большой.")}
                    data.append(byte)
                }
                json=try decode(data,response)
            }
        } else {json=try await fetch(request)}
        try Task.checkCancellation()
        func result(_ answer:Any) -> Any {
            guard body["metrics"] as? Bool == true else {return answer}
            var stats:Object=["seconds":-start.timeIntervalSinceNow]
            if let first {stats["first"]=first}
            if let usage=json["usage"] as? Object {
                for key in ["prompt_tokens","completion_tokens","total_tokens","cost"] {
                    if let n=usage[key] as? NSNumber, n.doubleValue>=0 {stats[key]=n}
                }
            }
            return ["answer":answer,"stats":stats] as Object
        }
        if !chat {
            var page=json, ids=Set<String>(), cursors=Set<String>()
            while true {
                guard let models=page["data"] as? [Object] else { throw Failure("В ответе /models нет списка data.") }
                let names=models.compactMap{$0["id"] as? String}
                ids.formUnion(names)
                guard page["has_more"] as? Bool == true else { return ids.sorted() }
                guard let last=(page["last_id"] as? String) ?? names.last, !last.isEmpty,
                      cursors.count < 100, cursors.insert(last).inserted else {
                    throw Failure("Сервер не вернул следующую страницу моделей. Введите ID вручную.")
                }
                // Follow OpenAI cursor pagination only on the configured endpoint.
                request.url=url.appending(queryItems:[URLQueryItem(name:"after",value:last)])
                page=try await fetch(request)
            }
        }
        if let choices = json["choices"] as? [Object], let message = choices.first?["message"] as? Object {
            // Function calling: the assistant message may carry tool_calls with
            // null or empty content. Return them as a structured object; the UI
            // runs the tools and sends the results back in the next request.
            if let calls = message["tool_calls"] as? [Object], !calls.isEmpty {
                let mapped:[[String:Any]] = calls.compactMap { call in
                    guard let function = call["function"] as? Object, let name = function["name"] as? String else { return nil }
                    return [
                        "id": (call["id"] as? String) ?? UUID().uuidString,
                        "name": name,
                        "arguments": (function["arguments"] as? String) ?? "{}",
                    ]
                }
                let reply:Object = ["content":(message["content"] as? String) ?? "", "tool_calls":mapped]
                return result(reply)
            }
            if let answer = message["content"] as? String, !answer.isEmpty { return result(answer) }
        }
        throw Failure("Пустой ответ или несовместимый формат API.")
    }

    private func fetch(_ request:URLRequest) async throws -> Object {
        let (bytes,response) = try await session.bytes(for:request)
        var data=Data()
        for try await byte in bytes{
            if data.count>=16_777_216 {throw Failure("Ответ API слишком большой.")}
            data.append(byte)
        }
        return try decode(data,response)
    }
    private func decode(_ data:Data,_ response:URLResponse) throws -> Object {
        let code = (response as? HTTPURLResponse)?.statusCode ?? 0
        let json = (try? JSONSerialization.jsonObject(with:data)) as? Object
        if code == 401 { throw Failure("HTTP 401 · Требуется действующий API-ключ. Введите его без префикса Bearer.") }
        if let error = json?["error"] as? Object, let message = error["message"] as? String { throw Failure(message) }
        guard (200...299).contains(code) else { throw Failure("HTTP \(code) · Проверьте адрес, ключ и модель.") }
        guard let json else { throw Failure("Сервер не вернул JSON.") }
        return json
    }
}
