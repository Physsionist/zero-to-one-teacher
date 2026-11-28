import Foundation

struct Bootstrap: Decodable {
    let profile: LearnerProfile
    let guides: [GuideSummary]
    let liveAvailable: Bool
    let unlocked: Bool
    let samples: [SampleGuide]
}

struct SampleGuide: Decodable, Identifiable {
    let id: String
    let title: String
    let query: String
    let description: String
}

struct GuideSummary: Decodable, Identifiable {
    let id: String
    let title: String
    let subtitle: String
    let minutes: Int
    let createdAt: String
    let mode: String
}

struct LearnerProfile: Codable {
    let version: Int
    var background: String
    var goals: String
    var presentation: String
    var detail: String
    let memories: [LearningMemory]
}

struct LearningMemory: Codable, Identifiable {
    let id: String
    let topic: String
    let observation: String
    let source: String
    let createdAt: String
}

struct Guide: Decodable, Identifiable {
    let id: String
    let title: String
    let subtitle: String
    let query: String
    let createdAt: String
    let researchAsOf: String
    let minutes: Int
    let mode: String
    let objectives: [String]
    let prerequisites: [String]
    let adaptation: String
    let sections: [GuideSection]
    let sources: [GuideSource]
    let nextSteps: [String]
    let provenance: Provenance
}

struct GuideSection: Decodable, Identifiable {
    let id: String
    let title: String
    let purpose: String
    let minutes: Double
    let blocks: [GuideBlock]
}

struct GuideSource: Decodable, Identifiable {
    let id: String
    let title: String
    let url: String
    let authors: String
    let publishedAt: String
    let accessedAt: String
    let kind: String
    let access: String
    let excerpt: String
    let limitation: String
    var accessLabel: String { access == "full_text" ? "Full-text extract" : access.capitalized }
}

struct Provenance: Decodable {
    let harnessVersion: String
    let profileVersion: Int
    let model: String
    let reviewed: Bool
    let limitations: [String]
}

// Reject unknown blocks instead of silently dropping lesson content.
enum GuideBlock: Decodable {
    case paragraph(text: String, sourceIds: [String])
    case callout(title: String, text: String, tone: String)
    case list(items: [String])
    case comparison(title: String, question: String, columns: [String], rows: [[String]], takeaway: String)
    case process(title: String, question: String, steps: [ProcessStep], takeaway: String)
    case deepDive(title: String, text: String, sourceIds: [String])
    case check(question: String, answer: String, explanation: String)

    private enum Keys: String, CodingKey {
        case type, text, sourceIds, title, tone, items, question, columns, rows, takeaway, steps, answer, explanation
    }

    init(from decoder: Decoder) throws {
        let v = try decoder.container(keyedBy: Keys.self)
        let type = try v.decode(String.self, forKey: .type)
        switch type {
        case "paragraph":
            self = .paragraph(text: try v.decode(String.self, forKey: .text), sourceIds: try v.decode([String].self, forKey: .sourceIds))
        case "callout":
            self = .callout(title: try v.decode(String.self, forKey: .title), text: try v.decode(String.self, forKey: .text), tone: try v.decode(String.self, forKey: .tone))
        case "list":
            self = .list(items: try v.decode([String].self, forKey: .items))
        case "comparison":
            self = .comparison(title: try v.decode(String.self, forKey: .title), question: try v.decode(String.self, forKey: .question), columns: try v.decode([String].self, forKey: .columns), rows: try v.decode([[String]].self, forKey: .rows), takeaway: try v.decode(String.self, forKey: .takeaway))
        case "process":
            self = .process(title: try v.decode(String.self, forKey: .title), question: try v.decode(String.self, forKey: .question), steps: try v.decode([ProcessStep].self, forKey: .steps), takeaway: try v.decode(String.self, forKey: .takeaway))
        case "deep_dive":
            self = .deepDive(title: try v.decode(String.self, forKey: .title), text: try v.decode(String.self, forKey: .text), sourceIds: try v.decode([String].self, forKey: .sourceIds))
        case "check":
            self = .check(question: try v.decode(String.self, forKey: .question), answer: try v.decode(String.self, forKey: .answer), explanation: try v.decode(String.self, forKey: .explanation))
        default:
            throw DecodingError.dataCorruptedError(forKey: .type, in: v, debugDescription: "Unsupported guide block: \(type)")
        }
    }
}

struct ProcessStep: Decodable { let title: String; let text: String }

struct GenerationJob: Decodable, Identifiable {
    let id: String
    let status: String
    let message: String
    let guideId: String?
    let error: String?
    let createdAt: String
    let updatedAt: String
    var isTerminal: Bool { ["ready", "failed", "cancelled"].contains(status) }
}

struct CreateGuide: Encodable {
    let query: String
    let minutes: Int
    let mode: String
    var parentGuideId: String? = nil
    var instruction: String? = nil
}

struct Feedback: Encodable {
    let idempotencyKey: String
    var clarity: String?
    var length: String?
    var depth: String?
    var comment: String?
}

struct ProfileUpdate: Encodable {
    let background: String
    let goals: String
    let presentation: String
    let detail: String
}

struct ProfileResponse: Decodable { let profile: LearnerProfile }
struct CreateResponse: Decodable { let jobId: String }
struct EmptyRequest: Encodable {}
struct UnlockRequest: Encodable { let code: String }

enum PrimerFormat {
    static func date(_ value: String, timeZone: TimeZone = .current, locale: Locale = .current) -> String {
        // Publication dates identify calendar days, rather than instants to shift.
        if value.range(of: #"^\d{4}-\d{2}-\d{2}$"#, options: .regularExpression) != nil { return value }
        let parser = ISO8601DateFormatter()
        parser.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        var instant = parser.date(from: value)
        if instant == nil {
            parser.formatOptions = [.withInternetDateTime]
            instant = parser.date(from: value)
        }
        guard let instant else { return value }
        let display = DateFormatter()
        display.locale = locale
        display.timeZone = timeZone
        display.dateStyle = .medium
        display.timeStyle = .none
        return display.string(from: instant)
    }
}
