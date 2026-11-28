import Foundation

@main
struct ModelContractCheck {
    static func main() throws {
        let url = URL(fileURLWithPath: CommandLine.arguments[1])
        let guides = try JSONDecoder().decode([Guide].self, from: Data(contentsOf: url))
        precondition(guides.count == 2, "Expected both curated sample guides")
        var blockTypes = Set<String>()
        for guide in guides {
            precondition(!guide.title.isEmpty && !guide.sections.isEmpty)
            let sources = Set(guide.sources.map(\.id))
            for section in guide.sections {
                for block in section.blocks {
                    switch block {
                    case let .paragraph(_, ids):
                        blockTypes.insert("paragraph")
                        precondition(Set(ids).isSubset(of: sources))
                    case .callout: blockTypes.insert("callout")
                    case .list: blockTypes.insert("list")
                    case let .comparison(_, _, columns, rows, _):
                        blockTypes.insert("comparison")
                        precondition(rows.allSatisfy { $0.count == columns.count })
                    case .process: blockTypes.insert("process")
                    case let .deepDive(_, _, ids):
                        blockTypes.insert("deep_dive")
                        precondition(Set(ids).isSubset(of: sources))
                    case .check: blockTypes.insert("check")
                    }
                }
            }
        }
        precondition(blockTypes.count == 7, "The real samples must exercise every native block decoder")
        let unknownBlock = Data("{\"type\":\"unknown\"}".utf8)
        precondition((try? JSONDecoder().decode(GuideBlock.self, from: unknownBlock)) == nil)
        _ = try APIClient(address: "https://example.com")
        _ = try APIClient(address: "http://localhost:5173")
        _ = try APIClient(address: "http://My-Mac.local:5173")
        for invalid in ["http://example.com", "https://user:secret@example.com", "https://example.com?token=x", "not a URL"] {
            precondition((try? APIClient(address: invalid)) == nil)
        }
        let feedback = Feedback(idempotencyKey: UUID().uuidString, clarity: "clear")
        let object = try JSONSerialization.jsonObject(with: JSONEncoder().encode(feedback)) as! [String: Any]
        precondition(object["clarity"] as? String == "clear" && object["length"] == nil)
        let singapore = TimeZone(identifier: "Asia/Singapore")!
        let english = Locale(identifier: "en_US")
        precondition(PrimerFormat.date("2026-11-28T16:30:00Z", timeZone: singapore, locale: english) == "Nov 29, 2026")
        precondition(PrimerFormat.date("2026-11-28T16:30:00.123Z", timeZone: singapore, locale: english) == "Nov 29, 2026")
        precondition(PrimerFormat.date("2026-11-28", timeZone: singapore, locale: english) == "2026-11-28")
        precondition(PrimerFormat.date("unknown", timeZone: singapore, locale: english) == "unknown")
        print("Native contract check passed: real samples, seven block types, citations, URL validation, feedback encoding, local dates.")
    }
}
