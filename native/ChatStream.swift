import Foundation

// Accumulate fragmented OpenAI function calls. No partially received
// arguments are passed to the agent.
struct ChatStream {
    struct Tool {
        var id="", name="", arguments=""
    }
    var tools=[Int:Tool]()
    var text="", pending=""
    var usage=Object()
    var finished=false,done=false
    var lastFlush=Date()
    mutating func receive(_ line:String) throws -> String? {
        guard line.hasPrefix("data:") else {return nil}
        let data=line.dropFirst(5).trimmingCharacters(in:.whitespaces)
        if data=="[DONE]" { done=true;return nil }
        if data.isEmpty {return nil}
        guard let json=try JSONSerialization.jsonObject(with:Data(data.utf8)) as? Object else {throw Failure("Некорректное событие потока.")}
        if let e=json["error"] as? Object {throw Failure(e["message"] as? String ?? "Ошибка потока.")}
        if let stats=json["usage"] as? Object {usage=stats}
        guard let choice=(json["choices"] as? [Object])?.first else {return nil}
        if let reason=choice["finish_reason"] as? String {
            if reason=="length" || reason=="content_filter" {throw Failure("Ответ модели прерван: "+reason)}
            finished=true
        }
        let delta=choice["delta"] as? Object ?? [:]
        for part in delta["tool_calls"] as? [Object] ?? [] {
            let index=part["index"] as? Int ?? 0
            guard (0..<128).contains(index) else{throw Failure("Слишком много вызовов инструментов.")}
            var tool=tools[index] ?? Tool()
            if let id=part["id"] as? String,!id.isEmpty {tool.id=id}
            if let fn=part["function"] as? Object {
                tool.name += fn["name"] as? String ?? ""
                tool.arguments += fn["arguments"] as? String ?? ""
            }
            tools[index]=tool
        }
        guard let value=delta["content"] as? String,!value.isEmpty else {return nil}
        let first=text.isEmpty
        text+=value;pending+=value
        if first || -lastFlush.timeIntervalSinceNow>=0.045 {
            lastFlush=Date()
            defer {pending=""}
            return pending
        }
        return nil
    }
    func response() throws -> Object {
        guard done || finished else {throw Failure("Соединение прервано до завершения ответа.")}
        let calls=try tools.keys.sorted().map { index -> Object in
            let tool=tools[index]!
            guard !tool.name.isEmpty, (try? JSONSerialization.jsonObject(with:Data(tool.arguments.utf8))) is Object
            else {throw Failure("Модель вернула неполный вызов инструмента.")}
            return ["id":tool.id.isEmpty ? UUID().uuidString:tool.id,"function":["name":tool.name,"arguments":tool.arguments]]
        }
        let message:Object=["content":text,"tool_calls":calls]
        return ["choices":[["message":message]],"usage":usage]
    }
}
