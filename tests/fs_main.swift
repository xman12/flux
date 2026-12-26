import Foundation
import Darwin

// Standalone checks for native/FS.swift. Compiled together with FS.swift only
// (no App/Terminal/Provider), so the file tools stay independent of the app.
// Prints "PASS native fs tools" on success; any failed check prints a FAIL line
// with file:line and exits non-zero.

struct TestFailure: Error, CustomStringConvertible {
    let description: String
}

func expect(_ condition: Bool, _ message: String, file: String = #fileID, line: Int = #line) throws {
    if !condition { throw TestFailure(description: "\(file):\(line): \(message)") }
}

func expectEqual<T: Equatable>(_ actual: T, _ expected: T, _ what: String, file: String = #fileID, line: Int = #line) throws {
    if actual != expected {
        throw TestFailure(description: "\(file):\(line): \(what): expected \(expected), got \(actual)")
    }
}

func expectFailure(_ what: String, containing needle: String, file: String = #fileID, line: Int = #line, _ body: () throws -> Any) throws {
    do {
        _ = try body()
    } catch let failure as FSFailure {
        let message = failure.errorDescription ?? ""
        guard message.contains(needle) else {
            throw TestFailure(description: "\(file):\(line): \(what): expected error containing '\(needle)', got '\(message)'")
        }
        return
    } catch {
        throw TestFailure(description: "\(file):\(line): \(what): expected FSFailure containing '\(needle)', got \(error)")
    }
    throw TestFailure(description: "\(file):\(line): \(what): expected failure containing '\(needle)', but the call succeeded")
}

func writeFixture(_ path: String, _ content: String, file: String = #fileID, line: Int = #line) throws {
    do { try content.write(toFile: path, atomically: true, encoding: .utf8) }
    catch { throw TestFailure(description: "\(file):\(line): fixture write failed at \(path): \(error)") }
}

func entriesOf(_ reply: [String: Any], _ what: String, file: String = #fileID, line: Int = #line) throws -> [[String: Any]] {
    guard let entries = reply["entries"] as? [[String: Any]] else {
        throw TestFailure(description: "\(file):\(line): \(what): reply has no entries array")
    }
    return entries
}

func findEntry(_ name: String, _ entries: [[String: Any]]) -> [String: Any]? {
    entries.first { ($0["name"] as? String) == name }
}

func names(_ entries: [[String: Any]]) -> [String] {
    entries.compactMap { $0["name"] as? String }
}

@main
struct FSTests {
    static func main() {
        let fm = FileManager.default
        let root = (fm.temporaryDirectory.appendingPathComponent("flux-fs-test-\(UUID().uuidString)").path as NSString).standardizingPath
        do {
            try fm.createDirectory(atPath: root, withIntermediateDirectories: true)
            try run(root: root)
            try? fm.removeItem(atPath: root)
            print("PASS native fs tools")
        } catch {
            try? fm.removeItem(atPath: root)
            print("FAIL native fs tools: \(error)")
            exit(1)
        }
    }

    static func run(root: String) throws {
        let fm = FileManager.default

        let resolved = realpath(root,nil)!
        defer { free(resolved) }
        let physical = String(cString:resolved)
        try fm.createSymbolicLink(atPath:root+"/linked",withDestinationPath:root+"/missing")
        for path in ["../other",root+"-other",".env.local",".ssh/config","linked/file","key.pem"] {
            try expectFailure("protected path",containing:"защищён") {try agentPath(path,root:physical)}
        }
        try fm.removeItem(atPath:root+"/linked")
        try expectEqual(try agentPath("src/file",root:physical),physical+"/src/file","inside project")

        // Fixture tree:
        //   alpha.txt  "hello world\n"        12 bytes
        //   bin.dat    invalid UTF-8 bytes     4 bytes
        //   emoji.txt  3 emoji (3 Characters) 12 bytes
        //   empty.txt  ""                      0 bytes
        //   long.txt   10 Cyrillic Characters 20 bytes
        //   big.txt    200010 "a"            200010 bytes
        //   sub/{.env,beta.txt,nested/gamma.txt}
        //   many/f000.txt … f504.txt (505 files, exercises the 500 cap)
        let alpha = "hello world\n"
        let binary: [UInt8] = [0xFF, 0xFE, 0x00, 0x80]
        let long = "абвгдеёжзи"
        let emoji = "😀😀😀"
        let big = String(repeating: "a", count: 200_010)
        try writeFixture(root + "/alpha.txt", alpha)
        try writeFixture(root + "/empty.txt", "")
        do { try Data(binary).write(to: URL(fileURLWithPath: root + "/bin.dat")) }
        catch { throw TestFailure(description: "fixture write failed at bin.dat: \(error)") }
        try writeFixture(root + "/long.txt", long)
        try writeFixture(root + "/emoji.txt", emoji)
        try writeFixture(root + "/big.txt", big)
        try fm.createDirectory(atPath: root + "/sub/nested", withIntermediateDirectories: true)
        try writeFixture(root + "/sub/beta.txt", "beta")
        try writeFixture(root + "/sub/.env", "secret=1")
        try writeFixture(root + "/sub/nested/gamma.txt", "gamma")
        try fm.createDirectory(atPath: root + "/many", withIntermediateDirectories: true)
        for i in 0..<505 {
            let path = root + "/many/" + String(format: "f%03d.txt", i)
            guard fm.createFile(atPath: path, contents: Data()) else {
                throw TestFailure(description: "could not create fixture \(path)")
            }
        }

        // --- fsResolve ---------------------------------------------------
        try expectEqual(fsResolve("", cwd: root), root, "empty path resolves to cwd")
        try expectEqual(fsResolve(".", cwd: root), root, "'.' resolves to cwd")
        try expectEqual(fsResolve("alpha.txt", cwd: root), root + "/alpha.txt", "relative path joins cwd")
        try expectEqual(fsResolve("./sub/../alpha.txt", cwd: root), root + "/alpha.txt", "'.' and '..' standardized")
        try expectEqual(fsResolve("sub/nested/../../alpha.txt", cwd: root), root + "/alpha.txt", "nested '..' standardized")
        try expectEqual(fsResolve("sub/./beta.txt", cwd: root), root + "/sub/beta.txt", "inner '.' standardized")
        try expectEqual(fsResolve("..", cwd: root + "/sub"), root, "'..' from sub reaches root")
        try expectEqual(fsResolve("sub/", cwd: root), root + "/sub", "trailing slash stripped")
        try expectEqual(fsResolve(root + "//sub///beta.txt", cwd: "/"), root + "/sub/beta.txt", "absolute path standardized")
        try expectEqual(fsResolve(root + "/sub/..", cwd: "/"), root, "absolute '..' standardized")
        try expectEqual(fsResolve("", cwd: root + "/sub/../sub/"), root + "/sub", "cwd standardized for empty path")
        try expectEqual(fsResolve("~", cwd: root), NSHomeDirectory(), "'~' expands to home")
        try expectEqual(fsResolve("~/", cwd: root), NSHomeDirectory(), "'~/' expands to home")
        try expectEqual(fsResolve("~/Documents/note.txt", cwd: root), NSHomeDirectory() + "/Documents/note.txt", "'~/…' expands under home")

        // --- fsList ------------------------------------------------------
        let rootReply = try fsList("", cwd: root)
        try expectEqual(rootReply["cwd"] as? String, root, "fsList cwd is the resolved path")
        let rootEntries = try entriesOf(rootReply, "fsList root")
        let expectedRoot = ["alpha.txt", "big.txt", "bin.dat", "emoji.txt", "empty.txt", "long.txt", "many", "sub"]
        try expectEqual(names(rootEntries), expectedRoot, "fsList root entries sorted by name")
        for entry in rootEntries {
            try expectEqual(Set(entry.keys), ["name", "type", "size"], "fsList entry keys for \(entry["name"] ?? "?")")
        }
        let listedFiles: [(String, Int)] = [("alpha.txt", 12), ("big.txt", 200_010), ("bin.dat", 4), ("emoji.txt", 12), ("empty.txt", 0), ("long.txt", 20)]
        for (name, size) in listedFiles {
            guard let entry = findEntry(name, rootEntries) else { throw TestFailure(description: "fsList root: missing entry \(name)") }
            try expectEqual(entry["type"] as? String, "file", "\(name) type")
            try expectEqual(entry["size"] as? Int, size, "\(name) size")
        }
        for name in ["many", "sub"] {
            guard let entry = findEntry(name, rootEntries) else { throw TestFailure(description: "fsList root: missing entry \(name)") }
            try expectEqual(entry["type"] as? String, "dir", "\(name) type")
            try expectEqual(entry["size"] as? Int, 0, "\(name) size is 0 for directories")
        }

        let subReply = try fsList("sub", cwd: root)
        try expectEqual(subReply["cwd"] as? String, root + "/sub", "fsList relative path resolves against cwd")
        let subEntries = try entriesOf(subReply, "fsList sub")
        try expectEqual(names(subEntries), [".env", "beta.txt", "nested"], "hidden files listed and sorted")
        guard let envEntry = findEntry(".env", subEntries) else { throw TestFailure(description: "fsList sub: missing .env") }
        try expectEqual(envEntry["size"] as? Int, 8, ".env size")
        guard let nestedEntry = findEntry("nested", subEntries) else { throw TestFailure(description: "fsList sub: missing nested") }
        try expectEqual(nestedEntry["type"] as? String, "dir", "nested type")

        let dotdotReply = try fsList("..", cwd: root + "/sub")
        try expectEqual(dotdotReply["cwd"] as? String, root, "fsList '..' from sub lists root")
        let dotdotEntries = try entriesOf(dotdotReply, "fsList ..")
        try expectEqual(names(dotdotEntries), names(rootEntries), "fsList '..' sees the same root entries")

        let absReply = try fsList(root + "/sub/nested", cwd: "/")
        try expectEqual(absReply["cwd"] as? String, root + "/sub/nested", "fsList absolute path")
        let absEntries = try entriesOf(absReply, "fsList absolute")
        try expectEqual(names(absEntries), ["gamma.txt"], "fsList absolute entries")

        let homeReply = try fsList("~", cwd: root)
        try expectEqual(homeReply["cwd"] as? String, NSHomeDirectory(), "fsList '~' resolves to home")
        let homeEntries = try entriesOf(homeReply, "fsList home")
        try expect(homeEntries.count <= 500, "fsList home entries capped at 500")
        for entry in homeEntries {
            let type = entry["type"] as? String
            try expect(type == "dir" || type == "file", "home entry type is dir or file")
        }

        let manyReply = try fsList("many", cwd: root)
        try expectEqual(manyReply["cwd"] as? String, root + "/many", "fsList many cwd")
        let manyEntries = try entriesOf(manyReply, "fsList many")
        try expectEqual(manyEntries.count, 500, "fsList caps entries at 500")
        try expectEqual(manyEntries.first.flatMap { $0["name"] as? String }, "f000.txt", "capped list keeps the first sorted name")
        try expectEqual(manyEntries.last.flatMap { $0["name"] as? String }, "f499.txt", "capped list keeps the first 500 sorted names")

        try expectFailure("fsList missing directory", containing: "Каталог не найден: \(root)/nope") { try fsList("nope", cwd: root) }
        try expectFailure("fsList file target", containing: "Это не каталог: \(root)/alpha.txt") { try fsList("alpha.txt", cwd: root) }
        try expectFailure("fsList missing via '..'", containing: "Каталог не найден: \(root)/missing") { try fsList("../missing", cwd: root + "/sub") }

        // --- fsRead ------------------------------------------------------
        let alphaReply = try fsRead("alpha.txt", cwd: root)
        try expectEqual(Set(alphaReply.keys), ["content", "truncated", "size"], "fsRead keys")
        try expectEqual(alphaReply["content"] as? String, alpha, "fsRead default limit returns full content")
        try expectEqual(alphaReply["truncated"] as? Bool, false, "small file is not truncated")
        try expectEqual(alphaReply["size"] as? Int, 12, "fsRead size is bytes")

        let longReply = try fsRead("long.txt", cwd: root, limit: 4)
        try expectEqual(longReply["content"] as? String, "абвг", "fsRead prefix counts Characters")
        try expectEqual(longReply["truncated"] as? Bool, true, "fsRead truncated flag")
        try expectEqual(longReply["size"] as? Int, 20, "fsRead size counts UTF-8 bytes")

        let exactReply = try fsRead("long.txt", cwd: root, limit: 10)
        try expectEqual(exactReply["content"] as? String, long, "limit equal to Character count keeps full content")
        try expectEqual(exactReply["truncated"] as? Bool, false, "limit equal to Character count is not truncated")

        let emojiReply = try fsRead("emoji.txt", cwd: root, limit: 2)
        try expectEqual(emojiReply["content"] as? String, "😀😀", "fsRead never cuts a Character")
        try expectEqual(emojiReply["truncated"] as? Bool, true, "emoji file truncated at 2 Characters")
        try expectEqual(emojiReply["size"] as? Int, 12, "emoji file byte size")

        let zeroReply = try fsRead("alpha.txt", cwd: root, limit: 0)
        try expectEqual(zeroReply["content"] as? String, "h", "limit below 1 clamps to 1")
        try expectEqual(zeroReply["truncated"] as? Bool, true, "clamped limit still truncates")

        let negativeReply = try fsRead("alpha.txt", cwd: root, limit: -100)
        try expectEqual(negativeReply["content"] as? String, "h", "negative limit clamps to 1")

        let cappedReply = try fsRead("big.txt", cwd: root, limit: 999_999)
        try expectEqual((cappedReply["content"] as? String)?.count, 200_000, "limit above 200000 clamps to 200000")
        try expectEqual(cappedReply["truncated"] as? Bool, true, "big file truncated at the max limit")
        try expectEqual(cappedReply["size"] as? Int, 200_010, "big file size")

        let emptyReply = try fsRead("empty.txt", cwd: root)
        try expectEqual(emptyReply["content"] as? String, "", "empty file content")
        try expectEqual(emptyReply["truncated"] as? Bool, false, "empty file is not truncated")
        try expectEqual(emptyReply["size"] as? Int, 0, "empty file size")

        let relativeReply = try fsRead("sub/nested/../nested/gamma.txt", cwd: root)
        try expectEqual(relativeReply["content"] as? String, "gamma", "relative path with '..'")
        try expectEqual(relativeReply["size"] as? Int, 5, "gamma size")

        let absReadReply = try fsRead(root + "/sub/beta.txt", cwd: "/")
        try expectEqual(absReadReply["content"] as? String, "beta", "absolute path read")

        try expectFailure("fsRead missing file", containing: "Файл не найден: \(root)/nope.txt") { try fsRead("nope.txt", cwd: root) }
        try expectFailure("fsRead directory", containing: "Это не файл: \(root)/sub") { try fsRead("sub", cwd: root) }
        try expectFailure("fsRead binary", containing: "Двоичный файл не поддерживается") { try fsRead("bin.dat", cwd: root) }

        // --- fsWrite -----------------------------------------------------
        let cyrillic = "новый файл"
        let writeReply = try fsWrite("out.txt", cwd: root, content: cyrillic)
        try expectEqual(Set(writeReply.keys), ["ok", "bytes"], "fsWrite keys")
        try expectEqual(writeReply["ok"] as? Bool, true, "fsWrite ok")
        try expectEqual(writeReply["bytes"] as? Int, cyrillic.utf8.count, "fsWrite bytes counts UTF-8")
        let written = try fsRead("out.txt", cwd: root)
        try expectEqual(written["content"] as? String, cyrillic, "fsWrite content round-trips")
        try expectEqual(written["size"] as? Int, cyrillic.utf8.count, "fsWrite size on disk")

        let overwriteReply = try fsWrite("out.txt", cwd: root, content: "old")
        try expectEqual(overwriteReply["bytes"] as? Int, 3, "overwrite bytes")
        let overwritten = try fsRead("out.txt", cwd: root)
        try expectEqual(overwritten["content"] as? String, "old", "fsWrite overwrites an existing file")
        try expectEqual(overwritten["size"] as? Int, 3, "overwritten file size")

        let nestedReply = try fsWrite("deep/a/b/c.txt", cwd: root, content: "deep")
        try expectEqual(nestedReply["ok"] as? Bool, true, "nested fsWrite ok")
        var nestedIsDir: ObjCBool = false
        try expect(fm.fileExists(atPath: root + "/deep/a/b", isDirectory: &nestedIsDir) && nestedIsDir.boolValue, "fsWrite creates intermediate directories")
        let nestedRead = try fsRead("deep/a/b/c.txt", cwd: root)
        try expectEqual(nestedRead["content"] as? String, "deep", "nested fsWrite content")

        let subWriteReply = try fsWrite("nested/fromsub.txt", cwd: root + "/sub", content: "from sub")
        try expectEqual(subWriteReply["bytes"] as? Int, 8, "fsWrite relative to session cwd")
        let subRead = try fsRead("sub/nested/fromsub.txt", cwd: root)
        try expectEqual(subRead["content"] as? String, "from sub", "fsWrite relative path lands under cwd")

        let absWriteReply = try fsWrite(root + "/abs.txt", cwd: "/", content: "absolute")
        try expectEqual(absWriteReply["bytes"] as? Int, 8, "fsWrite absolute path bytes")
        let absWritten = try fsRead("abs.txt", cwd: root)
        try expectEqual(absWritten["content"] as? String, "absolute", "fsWrite absolute path content")

        let emptyWriteReply = try fsWrite("empty-out.txt", cwd: root, content: "")
        try expectEqual(emptyWriteReply["ok"] as? Bool, true, "empty fsWrite ok")
        try expectEqual(emptyWriteReply["bytes"] as? Int, 0, "empty fsWrite bytes")
        let emptyWritten = try fsRead("empty-out.txt", cwd: root)
        try expectEqual(emptyWritten["content"] as? String, "", "empty fsWrite content")
        try expectEqual(emptyWritten["size"] as? Int, 0, "empty fsWrite size")

        try expectFailure("fsWrite target is a directory", containing: "Это каталог, а не файл: \(root)/sub") { try fsWrite("sub", cwd: root, content: "x") }
        try expectFailure("fsWrite parent is a file", containing: "Не удалось создать каталог:") { try fsWrite("alpha.txt/x.txt", cwd: root, content: "x") }
    }
}
