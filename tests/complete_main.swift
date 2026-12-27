import Foundation
import Darwin

// Standalone tests for native/Complete.swift. Compiled without the app:
//   swiftc -module-cache-path "$PWD/dist/cache" native/Complete.swift tests/complete_main.swift -o dist/complete-test
// The test creates its own temp directory tree and injects cwd/PATH, so it
// never needs a shell, a PTY, or an NSApplication instance.

@main
final class CompletionTests {
    static func main() {
        let tests = CompletionTests()
        exit(Int32(tests.run()))
    }

    private let fm = FileManager.default
    private var failures = 0

    private struct Reply {
        let start: Int
        let end: Int
        let words: [String]
        let raw: [String: Any]
    }

    private func caseInsensitiveOrder(_ a: String, _ b: String) -> Bool {
        let order = a.caseInsensitiveCompare(b)
        return order == .orderedSame ? a < b : order == .orderedAscending
    }

    private func fail(_ message: String, line: UInt = #line) {
        failures += 1
        FileHandle.standardError.write(Data("FAIL line \(line): \(message)\n".utf8))
    }

    private func check(_ condition: Bool, _ message: String, line: UInt = #line) {
        if !condition { fail(message, line: line) }
    }

    private func call(_ text: String, cursor: Int? = nil, cwd: String, path: String) -> Reply {
        let position = cursor ?? (text as NSString).length
        let raw = completeInput(text, cursor: position, cwd: cwd, path: path)
        return Reply(
            start: raw["start"] as? Int ?? -1,
            end: raw["end"] as? Int ?? -1,
            words: raw["words"] as? [String] ?? [],
            raw: raw
        )
    }

    // Asserts the full reply contract for one call: offsets, cursor, word list,
    // ordering, uniqueness, and the 60-candidate cap.
    private func expect(_ label: String, _ text: String, cursor: Int? = nil, cwd: String, path: String, start: Int, end: Int? = nil, words: [String], line: UInt = #line) {
        let position = cursor ?? (text as NSString).length
        let reply = call(text, cursor: cursor, cwd: cwd, path: path)
        let expectedEnd = end ?? position
        check(reply.start == start, "\(label): start \(reply.start), expected \(start)", line: line)
        check(reply.end == expectedEnd, "\(label): end \(reply.end), expected \(expectedEnd)", line: line)
        check(reply.words == words, "\(label): words \(reply.words), expected \(words)", line: line)
        check(reply.end == position, "\(label): end \(reply.end) must equal cursor \(position)", line: line)
        let length = (text as NSString).length
        check(reply.start >= 0 && reply.end >= reply.start && reply.end <= length, "\(label): offsets \(reply.start)..<\(reply.end) out of range for length \(length)", line: line)
        check(reply.words.count <= 60, "\(label): \(reply.words.count) candidates exceed cap 60", line: line)
        check(Set(reply.words).count == reply.words.count, "\(label): duplicate candidates \(reply.words)", line: line)
        check(reply.words == reply.words.sorted(by: caseInsensitiveOrder), "\(label): candidates not sorted case-insensitively \(reply.words)", line: line)
    }

    private func run() -> Int {
        let root = fm.temporaryDirectory.appendingPathComponent("flux-complete-\(UUID().uuidString)").path
        let bin = root + "/bin"
        let bin2 = root + "/bin2"
        let data = root + "/data"
        let docs = data + "/docs"
        let many = root + "/many"
        let uni = root + "/uni"
        let pathBin = bin
        let pathBoth = bin + ":" + bin2
        defer { try? fm.removeItem(atPath: root) }

        // Fixture tree:
        //   bin/   fluxtool, fluxother, .hidden-exec (executable), notexec (0644), adir/ (0755 dir)
        //   bin2/  fluxtool (executable again), fluxzip (executable)
        //   data/  file1.txt, file2.txt, .hidden.txt, .secret/, docs/guide.md, docs/notes/
        //   many/  cap00.txt … cap69.txt
        //   uni/   привет.txt, "my file.txt", "my file2.txt"
        do {
            for directory in [bin, bin2, data, data + "/.secret", docs, docs + "/notes", many, uni, bin + "/adir"] {
                try fm.createDirectory(atPath: directory, withIntermediateDirectories: true)
            }
            for executable in [bin + "/fluxtool", bin + "/fluxother", bin + "/.hidden-exec", bin2 + "/fluxtool", bin2 + "/fluxzip"] {
                try Data("#!/bin/sh\nexit 0\n".utf8).write(to: URL(fileURLWithPath: executable))
                try fm.setAttributes([.posixPermissions: 0o755], ofItemAtPath: executable)
            }
            try Data("not executable\n".utf8).write(to: URL(fileURLWithPath: bin + "/notexec"))
            try fm.setAttributes([.posixPermissions: 0o644], ofItemAtPath: bin + "/notexec")
            try fm.setAttributes([.posixPermissions: 0o755], ofItemAtPath: bin + "/adir")
            try Data("one\n".utf8).write(to: URL(fileURLWithPath: data + "/file1.txt"))
            try Data("two\n".utf8).write(to: URL(fileURLWithPath: data + "/file2.txt"))
            try Data("hidden\n".utf8).write(to: URL(fileURLWithPath: data + "/.hidden.txt"))
            try Data("# docs\n".utf8).write(to: URL(fileURLWithPath: docs + "/guide.md"))
            for index in 0..<70 {
                let name = String(format: "cap%02d.txt", index)
                try Data("many\n".utf8).write(to: URL(fileURLWithPath: many + "/" + name))
            }
            try Data("unicode\n".utf8).write(to: URL(fileURLWithPath: uni + "/привет.txt"))
            try Data("space\n".utf8).write(to: URL(fileURLWithPath: uni + "/my file.txt"))
            try Data("space\n".utf8).write(to: URL(fileURLWithPath: uni + "/my file2.txt"))
        } catch {
            fail("fixture setup failed: \(error)")
            return 1
        }

        // Tilde tests need a real entry under NSHomeDirectory() (it ignores HOME).
        // Use a uniquely named probe directory and always clean it up before exit.
        let home = NSHomeDirectory()
        let probeName = "flux-complete-probe-" + String(UUID().uuidString.prefix(8))
        let probePath = home + "/" + probeName
        var probeCreated = false
        do {
            try fm.createDirectory(atPath: probePath + "/subdir", withIntermediateDirectories: true)
            try Data("tilde\n".utf8).write(to: URL(fileURLWithPath: probePath + "/tilde-file.txt"))
            probeCreated = true
        } catch {
            probeCreated = false
        }
        defer { if probeCreated { try? fm.removeItem(atPath: probePath) } }

        // MARK: Reply shape
        let shape = call("flu", cwd: data, path: pathBin)
        check(Array(shape.raw.keys).sorted() == ["end", "start", "words"], "reply keys \(shape.raw.keys.sorted()), expected [end, start, words]")
        check(shape.raw["start"] is Int && shape.raw["end"] is Int, "start/end must be Int values, got \(type(of: shape.raw["start"]!))")
        check(shape.raw["words"] is [String], "words must be [String], got \(type(of: shape.raw["words"]!))")

        // MARK: Command position (PATH executables)
        expect("command prefix", "flu", cwd: data, path: pathBin, start: 0, words: ["fluxother", "fluxtool"])
        expect("command prefix case-insensitive", "FLU", cwd: data, path: pathBin, start: 0, words: ["fluxother", "fluxtool"])
        expect("command prefix narrows", "fluxo", cwd: data, path: pathBin, start: 0, words: ["fluxother"])
        check(call("flu", cwd: data, path: pathBin).words.contains("fluxtool"), "command-position completion must find fluxtool in PATH")
        expect("command dedupe across PATH dirs", "flu", cwd: data, path: pathBoth, start: 0, words: ["fluxother", "fluxtool", "fluxzip"])
        check(call("flu", cwd: data, path: pathBoth).words.filter { $0 == "fluxtool" }.count == 1, "same command in two PATH dirs must be deduplicated")
        expect("missing PATH dir is skipped", "flu", cwd: data, path: root + "/missing-bin:" + bin, start: 0, words: ["fluxother", "fluxtool"])
        expect("non-executable PATH file is skipped", "note", cwd: data, path: pathBin, start: 0, words: [])
        expect("directory on PATH is skipped", "adi", cwd: data, path: pathBin, start: 0, words: [])
        expect("command with no match", "qqq", cwd: data, path: pathBin, start: 0, words: [])
        expect("command hides dot executables by default", "h", cwd: data, path: pathBin, start: 0, words: ["hash", "history"])
        expect("command dot prefix finds hidden executable", ".h", cwd: data, path: pathBin, start: 0, words: [".hidden-exec"])

        // MARK: Command position (separators and wrappers)
        for wrapper in ["sudo", "env", "command", "exec", "nohup", "time", "nice", "ionice", "strace", "ltrace", "watch", "xargs"] {
            expect("wrapper \(wrapper)", wrapper + " flu", cwd: data, path: pathBin, start: (wrapper as NSString).length + 1, words: ["fluxother", "fluxtool"])
        }
        for (label, text) in [
            ("pipe", "echo hi | flu"),
            ("or", "echo hi || flu"),
            ("and", "echo hi && flu"),
            ("semicolon", "echo hi; flu"),
            ("ampersand", "echo hi & flu"),
            ("subshell", "echo $(flu"),
            ("backtick", "echo `flu"),
            ("open paren", "(flu"),
        ] {
            let start = (text as NSString).range(of: "flu", options: .backwards).location
            expect("separator \(label)", text, cwd: data, path: pathBin, start: start, words: ["fluxother", "fluxtool"])
        }

        // MARK: Argument position (relative to cwd)
        expect("argument completes cwd files", "cat file", cwd: data, path: pathBin, start: 4, words: ["file1.txt", "file2.txt"])
        expect("argument short prefix", "cat fi", cwd: data, path: pathBin, start: 4, words: ["file1.txt", "file2.txt"])
        expect("argument case-insensitive prefix", "cat FILE", cwd: data, path: pathBin, start: 4, words: ["file1.txt", "file2.txt"])
        expect("argument dir gets trailing slash", "cat d", cwd: data, path: pathBin, start: 4, words: ["docs/"])
        expect("argument dir prefix", "cat do", cwd: data, path: pathBin, start: 4, words: ["docs/"])
        expect("argument exact dir", "cat docs", cwd: data, path: pathBin, start: 4, words: ["docs/"])
        expect("argument does not use PATH", "echo flu", cwd: data, path: pathBin, start: 5, words: [])
        expect("argument after wrapper flag stays argument", "sudo -u root flu", cwd: data, path: pathBin, start: 13, words: [])
        expect("grep argument", "grep file", cwd: data, path: pathBin, start: 5, words: ["file1.txt", "file2.txt"])
        expect("argument after space only matches last word", "cat my f", cwd: uni, path: pathBin, start: 7, words: [])

        // MARK: Path mode (./, ../, nested, absolute)
        expect("slash-dot lists cwd", "./", cwd: data, path: pathBin, start: 0, words: ["./docs/", "./file1.txt", "./file2.txt"])
        expect("slash-dot prefix", "./f", cwd: data, path: pathBin, start: 0, words: ["./file1.txt", "./file2.txt"])
        expect("slash-dot dir prefix", "./d", cwd: data, path: pathBin, start: 0, words: ["./docs/"])
        expect("nested slash-dot listing", "./docs/", cwd: data, path: pathBin, start: 0, words: ["./docs/guide.md", "./docs/notes/"])
        expect("parent relative prefix", "../fi", cwd: docs, path: pathBin, start: 0, words: ["../file1.txt", "../file2.txt"])
        expect("parent relative listing", "../", cwd: docs, path: pathBin, start: 0, words: ["../docs/", "../file1.txt", "../file2.txt"])
        expect("relative dir with slash", "cat docs/", cwd: data, path: pathBin, start: 4, words: ["docs/guide.md", "docs/notes/"])
        expect("relative dir file prefix", "cat docs/g", cwd: data, path: pathBin, start: 4, words: ["docs/guide.md"])
        expect("relative dir subdir prefix", "cat docs/n", cwd: data, path: pathBin, start: 4, words: ["docs/notes/"])
        expect("cwd with trailing slash", "cat fi", cwd: data + "/", path: pathBin, start: 4, words: ["file1.txt", "file2.txt"])
        expect("path mode lists non-executable file", "./no", cwd: bin, path: pathBin, start: 0, words: ["./notexec"])
        expect("path mode lists directory", "./ad", cwd: bin, path: pathBin, start: 0, words: ["./adir/"])
        expect("absolute path prefix", bin + "/flu", cwd: data, path: pathBin, start: 0, words: [bin + "/fluxother", bin + "/fluxtool"])
        expect("absolute directory listing", bin + "/", cwd: data, path: pathBin, start: 0, words: [bin + "/adir/", bin + "/fluxother", bin + "/fluxtool", bin + "/notexec"])
        // Dotfiles are hidden for ordinary prefixes and shown once the name starts with ".".
        expect("slash-dot dot prefix lists hidden", "./.", cwd: data, path: pathBin, start: 0, words: ["./.hidden.txt", "./.secret/"])
        expect("slash-dot hidden prefix", "./.h", cwd: data, path: pathBin, start: 0, words: ["./.hidden.txt"])
        expect("absolute hidden prefix", bin + "/.h", cwd: data, path: pathBin, start: 0, words: [bin + "/.hidden-exec"])
        expect("argument dot prefix lists hidden", "cat .", cwd: data, path: pathBin, start: 4, words: [".hidden.txt", ".secret/"])
        expect("argument hidden prefix", "cat .h", cwd: data, path: pathBin, start: 4, words: [".hidden.txt"])

        // MARK: Tilde expansion
        if probeCreated {
            let tildeDir = "~/" + probeName
            expect("tilde expands to home", tildeDir, cwd: data, path: pathBin, start: 0, words: [tildeDir + "/"])
            expect("tilde directory listing", tildeDir + "/", cwd: data, path: pathBin, start: 0, words: [tildeDir + "/subdir/", tildeDir + "/tilde-file.txt"])
            expect("tilde file prefix", tildeDir + "/tilde", cwd: data, path: pathBin, start: 0, words: [tildeDir + "/tilde-file.txt"])
        } else {
            // Unwritable home: still prove "~/" lists real home entries rather than cwd.
            let entries = ((try? fm.contentsOfDirectory(atPath: home)) ?? []).sorted(by: caseInsensitiveOrder)
            if let first = entries.first {
                let probe = "~/" + String(first.prefix(2))
                let reply = call(probe, cwd: data, path: pathBin)
                check(reply.start == 0 && reply.end == (probe as NSString).length, "tilde fallback offsets \(reply.start)..<\(reply.end)")
                check(reply.words.allSatisfy { $0.hasPrefix("~/") }, "tilde fallback candidates must keep ~/ prefix: \(reply.words)")
                var isDir: ObjCBool = false
                _ = fm.fileExists(atPath: home + "/" + first, isDirectory: &isDir)
                let expected = "~/" + first + (isDir.boolValue ? "/" : "")
                if entries.count <= 5000 {
                    check(reply.words.contains(expected), "tilde fallback expected \(expected) in \(reply.words)")
                }
            } else {
                check(call("~/", cwd: data, path: pathBin).words.isEmpty, "empty home should yield no tilde candidates")
            }
        }
        let bareTilde = call("~", cwd: data, path: pathBin)
        let homeEntries = (try? fm.contentsOfDirectory(atPath: home)) ?? []
        let visibleHome = homeEntries.filter { !$0.hasPrefix(".") }
        let hiddenHome = homeEntries.filter { $0.hasPrefix(".") }
        check(bareTilde.start == 0 && bareTilde.end == 1, "bare ~ offsets \(bareTilde.start)..<\(bareTilde.end)")
        check(bareTilde.words.allSatisfy { $0.hasPrefix("~/") && !$0.hasPrefix("~/.") }, "bare ~ candidates must be visible home entries: \(bareTilde.words)")
        check(bareTilde.words.count == min(60, visibleHome.count), "bare ~ count \(bareTilde.words.count), expected \(min(60, visibleHome.count))")
        let hiddenTilde = call("~/.", cwd: data, path: pathBin)
        check(hiddenTilde.start == 0 && hiddenTilde.end == 3, "tilde hidden offsets \(hiddenTilde.start)..<\(hiddenTilde.end), expected 0..<3")
        check(hiddenTilde.words.allSatisfy { $0.hasPrefix("~/.") }, "tilde dot prefix must list hidden home entries: \(hiddenTilde.words)")
        check(hiddenTilde.words.count == min(60, hiddenHome.count), "tilde hidden count \(hiddenTilde.words.count), expected \(min(60, hiddenHome.count))")

        // MARK: Quotes
        expect("double quote before word", "echo \"flu", cwd: data, path: pathBin, start: 9, end: 9, words: [])
        expect("single quote before word", "cat 'fi", cwd: data, path: pathBin, start: 7, end: 7, words: [])
        expect("quote before path word", "cat \"file", cwd: data, path: pathBin, start: 9, end: 9, words: [])
        expect("quote not adjacent still completes", "echo \"foo fi", cwd: data, path: pathBin, start: 10, words: ["file1.txt", "file2.txt"])
        expect("closed empty quotes", "echo ''", cwd: data, path: pathBin, start: 7, end: 7, words: [])

        // MARK: Empty word and delimiters
        expect("empty text", "", cursor: 0, cwd: data, path: pathBin, start: 0, end: 0, words: [])
        expect("trailing space", "echo ", cwd: data, path: pathBin, start: 5, end: 5, words: [])
        expect("only spaces", "   ", cwd: data, path: pathBin, start: 3, end: 3, words: [])
        expect("after pipe", "cat file1.txt|", cwd: data, path: pathBin, start: 14, end: 14, words: [])
        expect("after semicolon and space", "cat file1.txt; ", cwd: data, path: pathBin, start: 15, end: 15, words: [])
        expect("pipe splits word", "cat file1.txt|ech", cwd: data, path: pathBin, start: 14, words: ["echo"])
        expect("semicolon splits word", "cat file1.txt;ech", cwd: data, path: pathBin, start: 14, words: ["echo"])

        // MARK: UTF-16 offsets verified against NSString
        let emoji = "echo 😀 file1"
        let emojiLength = (emoji as NSString).length
        check(emojiLength == 13, "emoji fixture sanity: NSString length \(emojiLength), expected 13")
        let emojiRange = (emoji as NSString).range(of: "file1")
        let emojiReply = call(emoji, cwd: data, path: pathBin)
        check(emojiReply.start == emojiRange.location, "emoji start \(emojiReply.start), NSString says \(emojiRange.location)")
        check(emojiReply.end == NSMaxRange(emojiRange), "emoji end \(emojiReply.end), NSString says \(NSMaxRange(emojiRange))")
        check(emojiReply.end == emojiLength, "emoji end \(emojiReply.end) must equal cursor \(emojiLength)")
        check((emoji as NSString).substring(with: NSRange(location: emojiReply.start, length: emojiReply.end - emojiReply.start)) == "file1", "emoji replaced slice must be the word")
        check(emojiReply.words == ["file1.txt"], "emoji completion words \(emojiReply.words)")

        let compound = "cd docs && cat fi"
        let compoundRange = (compound as NSString).range(of: "fi", options: .backwards)
        let compoundReply = call(compound, cwd: data, path: pathBin)
        check(compoundReply.start == compoundRange.location, "compound start \(compoundReply.start), NSString says \(compoundRange.location)")
        check(compoundReply.end == NSMaxRange(compoundRange), "compound end \(compoundReply.end), NSString says \(NSMaxRange(compoundRange))")
        check((compound as NSString).substring(with: NSRange(location: compoundReply.start, length: compoundReply.end - compoundReply.start)) == "fi", "compound replaced slice must be the word")
        check(compoundReply.words == ["file1.txt", "file2.txt"], "compound completion words \(compoundReply.words)")

        let chained = "cat file1.txt; ech"
        let chainedRange = (chained as NSString).range(of: "ech")
        let chainedReply = call(chained, cwd: data, path: pathBin)
        check(chainedReply.start == chainedRange.location, "chained start \(chainedReply.start), NSString says \(chainedRange.location)")
        check(chainedReply.end == (chained as NSString).length, "chained end \(chainedReply.end) must equal cursor")
        check((chained as NSString).substring(with: NSRange(location: chainedReply.start, length: chainedReply.end - chainedReply.start)) == "ech", "chained replaced slice must be the word")
        check(chainedReply.words == ["echo"], "chained completion words \(chainedReply.words)")

        let pipeline = "echo file1.txt && flu"
        let pipelineRange = (pipeline as NSString).range(of: "flu", options: .backwards)
        let pipelineReply = call(pipeline, cwd: data, path: pathBin)
        check(pipelineReply.start == pipelineRange.location, "pipeline start \(pipelineReply.start), NSString says \(pipelineRange.location)")
        check(pipelineReply.end == NSMaxRange(pipelineRange), "pipeline end \(pipelineReply.end), NSString says \(NSMaxRange(pipelineRange))")
        check(pipelineReply.words == ["fluxother", "fluxtool"], "pipeline completion words \(pipelineReply.words)")

        // MARK: Cursor mid-word completes only up to the cursor
        let midFile = "cat file1.txt"
        let midFileReply = call(midFile, cursor: 8, cwd: data, path: pathBin)
        check(midFileReply.start == 4 && midFileReply.end == 8, "mid-file offsets \(midFileReply.start)..<\(midFileReply.end), expected 4..<8")
        check((midFile as NSString).substring(with: NSRange(location: 4, length: 4)) == "file", "mid-file prefix sanity")
        check(midFileReply.words == ["file1.txt", "file2.txt"], "mid-file words \(midFileReply.words)")

        let midArg = "echo file1.txt more"
        let midArgReply = call(midArg, cursor: 8, cwd: data, path: pathBin)
        check(midArgReply.start == 5 && midArgReply.end == 8, "mid-arg offsets \(midArgReply.start)..<\(midArgReply.end), expected 5..<8")
        check((midArg as NSString).substring(with: NSRange(location: midArgReply.start, length: midArgReply.end - midArgReply.start)) == "fil", "mid-arg replaced slice must be the typed prefix")
        check(midArgReply.words == ["file1.txt", "file2.txt"], "mid-arg words \(midArgReply.words)")

        let midCommand = "fluxother"
        let midCommandReply = call(midCommand, cursor: 3, cwd: data, path: pathBin)
        check(midCommandReply.start == 0 && midCommandReply.end == 3, "mid-command offsets \(midCommandReply.start)..<\(midCommandReply.end), expected 0..<3")
        check(midCommandReply.words == ["fluxother", "fluxtool"], "mid-command words \(midCommandReply.words)")

        let midSuffix = "cat fi mor"
        let midSuffixReply = call(midSuffix, cursor: 6, cwd: data, path: pathBin)
        check(midSuffixReply.start == 4 && midSuffixReply.end == 6, "mid-suffix offsets \(midSuffixReply.start)..<\(midSuffixReply.end), expected 4..<6")
        check(midSuffixReply.words == ["file1.txt", "file2.txt"], "mid-suffix words \(midSuffixReply.words)")

        // MARK: Max 60 cap
        let manyReply = call("cat cap", cwd: many, path: pathBin)
        check(manyReply.start == 4 && manyReply.end == 7, "cap offsets \(manyReply.start)..<\(manyReply.end), expected 4..<7")
        check(manyReply.words.count == 60, "cap should return 60 candidates, got \(manyReply.words.count)")
        check(manyReply.words.first == "cap00.txt" && manyReply.words.last == "cap59.txt", "cap range \(String(describing: manyReply.words.first))…\(String(describing: manyReply.words.last)), expected cap00.txt…cap59.txt")
        check(manyReply.words.allSatisfy { $0.hasPrefix("cap") && $0.hasSuffix(".txt") }, "cap candidates must match prefix")
        check(Set(manyReply.words).count == 60, "cap candidates must be unique")
        check(manyReply.words == manyReply.words.sorted(by: caseInsensitiveOrder), "cap candidates must be sorted")
        let manyCount = ((try? fm.contentsOfDirectory(atPath: many)) ?? []).count
        check(manyCount == 70, "cap fixture should hold 70 files, got \(manyCount)")

        // MARK: Builtins mixed with executables
        expect("builtin echo", "ech", cwd: data, path: pathBin, start: 0, words: ["echo"])
        expect("builtins exec and export", "ex", cwd: data, path: pathBin, start: 0, words: ["exec", "export"])
        expect("builtin pushd", "pu", cwd: data, path: pathBin, start: 0, words: ["pushd"])
        expect("builtin which", "whi", cwd: data, path: pathBin, start: 0, words: ["which"])
        expect("builtin cd", "cd", cwd: data, path: pathBin, start: 0, words: ["cd"])
        expect("builtins type and typeset", "typ", cwd: data, path: pathBin, start: 0, words: ["type", "typeset"])
        expect("builtins and PATH together", "f", cwd: data, path: pathBin, start: 0, words: ["fc", "fg", "fluxother", "fluxtool", "functions"])

        // MARK: Non-ASCII names
        let cyrillic = "cat прив"
        let cyrillicRange = (cyrillic as NSString).range(of: "прив")
        let cyrillicReply = call(cyrillic, cwd: uni, path: pathBin)
        check(cyrillicReply.start == cyrillicRange.location, "cyrillic start \(cyrillicReply.start), NSString says \(cyrillicRange.location)")
        check(cyrillicReply.end == (cyrillic as NSString).length, "cyrillic end \(cyrillicReply.end) must equal cursor")
        check((cyrillic as NSString).substring(with: NSRange(location: cyrillicReply.start, length: cyrillicReply.end - cyrillicReply.start)) == "прив", "cyrillic replaced slice must be the word")
        check(cyrillicReply.words == ["привет.txt"], "cyrillic words \(cyrillicReply.words)")
        expect("cyrillic uppercase prefix", "cat ПРИВ", cwd: uni, path: pathBin, start: 4, words: ["привет.txt"])
        expect("space in filename is a full replacement", "cat my", cwd: uni, path: pathBin, start: 4, words: ["my file.txt", "my file2.txt"])

        expect("cd lists only folders", "cd ", cwd: data, path: pathBin, start: 3, words: ["docs/"])
        expect("cd excludes files", "cd fi", cwd: data, path: pathBin, start: 3, words: [])
        expect("escaped space", "cat my\\ fi", cwd: uni, path: pathBin, start: 4, words: ["my file.txt", "my file2.txt"])

        // MARK: Missing directories never throw or crash
        let missing = root + "/missing-" + String(UUID().uuidString.prefix(8))
        expect("missing cwd argument", "cat fi", cwd: missing, path: pathBin, start: 4, words: [])
        expect("missing cwd relative path", "./x", cwd: missing, path: pathBin, start: 0, words: [])
        expect("missing cwd parent path", "../x", cwd: missing, path: pathBin, start: 0, words: [])
        expect("missing cwd command still uses PATH", "flu", cwd: missing, path: pathBin, start: 0, words: ["fluxother", "fluxtool"])
        expect("missing PATH dir only", "flu", cwd: data, path: missing, start: 0, words: [])
        expect("missing absolute path", missing + "/flu", cwd: data, path: pathBin, start: 0, words: [])
        expect("missing tilde path", "~/flux-missing-" + String(UUID().uuidString.prefix(8)) + "/", cwd: data, path: pathBin, start: 0, words: [])

        if failures == 0 {
            print("PASS native completion")
            return 0
        }
        FileHandle.standardError.write(Data("FAILED: \(failures) check(s)\n".utf8))
        return 1
    }
}
