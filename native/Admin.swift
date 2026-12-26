import Foundation

// Deliberately detached from the interactive zsh. Script input never appears
// in the shell history or the process argument list.
func runLocalChange(_ script:String,root:String,reply:@escaping (Any?,String?)->Void) throws {
    let process=Process(),input=Pipe(),output=Pipe()
    process.executableURL=URL(fileURLWithPath:"/bin/sh")
    process.arguments=["-s"]
    process.currentDirectoryURL=URL(fileURLWithPath:root)
    process.standardInput=input
    process.standardOutput=output
    process.standardError=FileHandle.nullDevice
    var env=ProcessInfo.processInfo.environment
    env["PATH"]="/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin"
    env["PWD"]=root
    process.environment=env
    try process.run()
    DispatchQueue.global().asyncAfter(deadline:.now()+120) {
        if process.isRunning {process.terminate()}
    }
    DispatchQueue.global().async {
        try? input.fileHandleForWriting.write(contentsOf:Data((script+"\n").utf8))
        try? input.fileHandleForWriting.close()
    }
    DispatchQueue.global().async {
        let data=output.fileHandleForReading.readDataToEndOfFile()
        process.waitUntilExit()
        DispatchQueue.main.async {
            let value:Object=["code":Int(process.terminationStatus),"out":String(decoding:data,as:UTF8.self)]
            reply(value,nil)
        }
    }
}
