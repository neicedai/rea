import Darwin
import Foundation

@main
struct ProcessRunTokenSnapshotProbe {
  static func main() throws {
    if CommandLine.arguments.dropFirst() == ["--metadata-probe"] {
      try metadataProbe()
      return
    }
    var sizeQueries = 0
    var readAttempts = 0
    let retried = readProcessSnapshot { _, output, size in
      guard output != nil else {
        sizeQueries += 1
        size = MemoryLayout<kinfo_proc>.stride
        return 0
      }
      readAttempts += 1
      if readAttempts == 1 {
        errno = ENOMEM
        return -1
      }
      size = 0
      return 0
    }

    let otherError = readProcessSnapshot { _, output, size in
      if output == nil {
        size = MemoryLayout<kinfo_proc>.stride
        return 0
      }
      errno = EACCES
      return -1
    }

    let output: [String: Any] = [
      "retriedAfterFreshSize": retried.failure == nil && sizeQueries == 2 && readAttempts == 2,
      "preservedOtherErrno": otherError.failure == "process_table_failed_\(EACCES)"
    ]
    let data = try JSONSerialization.data(withJSONObject: output, options: [.sortedKeys])
    FileHandle.standardOutput.write(data)
  }

  static func snapshot(_ rows: [kinfo_proc]) -> ProcessSnapshot {
    readProcessSnapshot { _, output, size in
      size = rows.count * MemoryLayout<kinfo_proc>.stride
      if let output {
        rows.withUnsafeBufferPointer { buffer in
          output.copyMemory(from: UnsafeRawPointer(buffer.baseAddress!), byteCount: size)
        }
      }
      return 0
    }
  }

  static func metadataProbe() throws {
    var live = kinfo_proc()
    live.kp_proc.p_pid = 77
    live.kp_eproc.e_ppid = 11
    live.kp_eproc.e_pgid = 55
    live.kp_eproc.e_ucred.cr_uid = UInt32.max - 1
    live.kp_proc.p_stat = Int8(SSLEEP)
    var zombie = live
    zombie.kp_proc.p_pid = 88
    zombie.kp_proc.p_stat = Int8(SZOMB)
    let table = readProcessTable(snapshot: snapshot([live, zombie]))
    let duplicate = readProcessTable(snapshot: snapshot([live, live]))
    let oversized = readProcessSnapshot { _, output, size in
      size = (output == nil ? 1 : 2) * MemoryLayout<kinfo_proc>.stride
      return 0
    }
    let encoded = try JSONEncoder().encode(table)
    let output: [String: Any] = [
      "table": try JSONSerialization.jsonObject(with: encoded),
      "duplicateFailure": duplicate.failure ?? "missing failure",
      "oversizedFailure": oversized.failure ?? "missing failure"
    ]
    FileHandle.standardOutput.write(
      try JSONSerialization.data(withJSONObject: output, options: [.sortedKeys])
    )
  }
}
