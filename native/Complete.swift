import Foundation
import Darwin

// Native Tab-completion for the Flux input editor. Pure filesystem reads only:
// nothing is executed, no shell state is queried, and any filesystem problem
// simply yields no candidates. "start" and "end" are UTF-16 code-unit offsets
// (NSString-compatible), so the client can splice any returned word verbatim in
// place of text[start..<end]. A word is always a full replacement candidate.

private let completionLimit = 60
private let scanLimit = 5000

// A word ends at any of these characters (quotes also suppress completion when
// they sit immediately before the word, i.e. inside a quoted argument).
private let delimiters: Set<UInt16> = Set(" \t\n|&;<>(){}'\"`".utf16)

// A word directly after one of these is still in command position.
private let commandWrappers: Set<String> = [
    "sudo", "env", "command", "exec", "nohup", "time", "nice", "ionice", "strace", "ltrace", "watch", "xargs",
]

// zsh builtins and reserved words offered in command position (duplicates removed).
private let zshBuiltins: [String] = [
    "cd", "echo", "export", "pwd", "alias", "unalias", "source", "set", "unset", "read", "printf", "test",
    "type", "which", "whence", "hash", "jobs", "kill", "bg", "fg", "wait", "eval", "exec", "return", "shift",
    "trap", "umask", "ulimit", "let", "local", "declare", "typeset", "readonly", "getopts", "pushd", "popd",
    "dirs", "chdir", "zstyle", "zmodload", "autoload", "bindkey", "vared", "zle", "print", "fc", "history",
    "r", "command", "builtin", "functions", "disable", "enable", "emulate", "limit", "log", "logout", "noglob",
    "rehash", "sched", "setopt", "stat", "suspend", "ttyctl", "unfunction", "unhash", "unlimit", "unsetopt",
    "where", "zcompile", "zformat", "zftp", "zparseopts", "zprof", "zpty", "zregexparse", "zsocket", "zsystem",
]

// Working directory of a live process (the zsh session), read from libproc.
// Falls back to the user's home directory when the information is unavailable.
func processCwd(_ pid: Int32, fallback: String = NSHomeDirectory()) -> String {
    var info = proc_vnodepathinfo()
    let size = Int32(MemoryLayout<proc_vnodepathinfo>.size)
    let result = proc_pidinfo(pid, PROC_PIDVNODEPATHINFO, 0, &info, size)
    guard result == size else { return fallback }
    let path = withUnsafePointer(to: &info.pvi_cdir.vip_path) { pointer in
        pointer.withMemoryRebound(to: CChar.self, capacity: Int(MAXPATHLEN)) { String(cString: $0) }
    }
    return path.isEmpty ? fallback : path
}

// Returns ["start": Int, "end": Int, "words": [String]] for the word ending at
// `cursor`, which is a UTF-16 code-unit offset into `text`. `cwd` and `path`
// are injected so the logic can be exercised without a running shell.
func completeInput(_ text: String, cursor: Int, cwd: String, path: String) -> [String: Any] {
    let units = Array(text.utf16)
    let end = min(max(cursor, 0), units.count)
    var start = 0
    var escaped = false
    var decoded: [UInt16] = []
    for i in 0..<end {
        let unit = units[i]
        if escaped { decoded.append(unit); escaped = false }
        else if unit == 0x5C { escaped = true }
        else if delimiters.contains(unit) { start = i + 1; decoded.removeAll(keepingCapacity: true) }
        else { decoded.append(unit) }
    }
    let nothing: [String: Any] = ["start": end, "end": end, "words": [String]()]
    let before = String(decoding: units[0..<start], as: UTF16.self)
    let directoriesOnly = before.split(whereSeparator: { "|&;\n".contains($0) }).last?.trimmingCharacters(in: .whitespaces) == "cd"
    if escaped || (start == end && !directoriesOnly) { return nothing }
    // Inside an open quote: the word starts right after ' or ", so leave it alone.
    if start > 0 && (units[start - 1] == 0x27 || units[start - 1] == 0x22) { return nothing }

    let word = String(decoding: decoded, as: UTF16.self)
    if directoriesOnly || word.contains("/") || word.hasPrefix("~") || word.hasPrefix("./") || word.hasPrefix("../") {
        return ["start": start, "end": end, "words": pathCandidates(word: word, cwd: cwd, directoriesOnly: directoriesOnly)]
    }
    if isCommandPosition(before) {
        return ["start": start, "end": end, "words": commandCandidates(prefix: word, path: path)]
    }
    return ["start": start, "end": end, "words": pathCandidates(word: word, cwd: cwd)]
}

// True when the text preceding the word puts the word in command position:
// nothing before it, a command separator, or a wrapper such as sudo/env/xargs.
private func isCommandPosition(_ before: String) -> Bool {
    let trimmed = before.trimmingCharacters(in: .whitespacesAndNewlines)
    if trimmed.isEmpty { return true }
    for separator in ["|", "||", "&&", ";", "&", "(", "`", "$("] where trimmed.hasSuffix(separator) {
        return true
    }
    let tokens = trimmed.split(whereSeparator: { $0.isWhitespace })
    if let last = tokens.last, commandWrappers.contains(String(last)) { return true }
    return false
}

// PATH mode: complete a path-like word (contains "/", or starts with "~", "./",
// "../") while preserving exactly the directory prefix the user typed.
private func pathCandidates(word: String, cwd: String, directoriesOnly: Bool = false) -> [String] {
    let home = NSHomeDirectory()
    // Split the typed word into the directory prefix to keep verbatim and the
    // last component to match against entries.
    let typedDir: String
    let base: String
    if word == "~" {
        // Bare "~" lists the home directory and completes to "~/…".
        typedDir = "~/"
        base = ""
    } else if word.hasSuffix("/") {
        typedDir = word
        base = ""
    } else if let slash = word.lastIndex(of: "/") {
        typedDir = String(word[...slash])
        base = String(word[word.index(after: slash)...])
    } else if word.hasPrefix("~") {
        // "~name": expansion turns this into <home>/name, so parent is home.
        typedDir = "~"
        base = String(word.dropFirst())
    } else {
        typedDir = ""
        base = word
    }

    let directory: String
    if typedDir.hasPrefix("~") {
        let rest = String(typedDir.dropFirst())
        if rest.isEmpty { directory = home }
        else { directory = home + (rest.hasPrefix("/") ? rest : "/" + rest) }
    } else if typedDir.hasPrefix("/") {
        directory = typedDir
    } else {
        let root = cwd.isEmpty ? home : cwd
        if typedDir.isEmpty { directory = root }
        else { directory = root.hasSuffix("/") ? root + typedDir : root + "/" + typedDir }
    }

    let fm = FileManager.default
    guard let entries = try? fm.contentsOfDirectory(atPath: directory) else { return [] }
    let prefix = base.lowercased()
    let showHidden = base.hasPrefix(".")
    var found: [String] = []
    for name in entries.prefix(scanLimit) {
        guard name.lowercased().hasPrefix(prefix) else { continue }
        guard showHidden || !name.hasPrefix(".") else { continue }
        let trailing = isDirectory(name, in: directory, fm) ? "/" : ""
        if directoriesOnly && trailing.isEmpty { continue }
        found.append(typedDir + name + trailing)
    }
    return ordered(found)
}

// COMMAND mode: executables found in PATH directories plus zsh builtins and
// keywords matching the prefix. Directories on PATH are never offered.
private func commandCandidates(prefix: String, path: String) -> [String] {
    let fm = FileManager.default
    let lower = prefix.lowercased()
    let showHidden = prefix.hasPrefix(".")
    var found: [String] = []
    for entry in path.split(separator: ":", omittingEmptySubsequences: true) {
        let directory = String(entry)
        guard let entries = try? fm.contentsOfDirectory(atPath: directory) else { continue }
        for name in entries.prefix(scanLimit) where name.lowercased().hasPrefix(lower) && (showHidden || !name.hasPrefix(".")) {
            let full = directory.hasSuffix("/") ? directory + name : directory + "/" + name
            var isDir: ObjCBool = false
            guard fm.fileExists(atPath: full, isDirectory: &isDir), !isDir.boolValue,
                  fm.isExecutableFile(atPath: full) else { continue }
            found.append(name)
        }
    }
    for builtin in zshBuiltins where builtin.lowercased().hasPrefix(lower) {
        found.append(builtin)
    }
    return ordered(found)
}

private func isDirectory(_ name: String, in directory: String, _ fm: FileManager) -> Bool {
    let full = directory.hasSuffix("/") ? directory + name : directory + "/" + name
    var isDir: ObjCBool = false
    return fm.fileExists(atPath: full, isDirectory: &isDir) && isDir.boolValue
}

// Deduplicate exactly, sort case-insensitively with a stable tie-break, cap at 60.
private func ordered(_ candidates: [String]) -> [String] {
    var seen = Set<String>()
    let unique = candidates.filter { seen.insert($0).inserted }
    let sorted = unique.sorted { a, b in
        let order = a.caseInsensitiveCompare(b)
        return order == .orderedSame ? a < b : order == .orderedAscending
    }
    return Array(sorted.prefix(completionLimit))
}
