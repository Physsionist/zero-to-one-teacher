import Foundation

enum APIError: LocalizedError {
    case invalidURL
    case response(Int, String)
    case invalidResponse
    var errorDescription: String? {
        switch self {
        case .invalidURL: return "Enter a valid HTTPS backend address, or a local development address."
        case let .response(_, message): return message
        case .invalidResponse: return "The server returned an unreadable response."
        }
    }
}

final class APIClient {
    private let baseURL: URL
    private let session: URLSession

    init(address: String) throws {
        guard var c = URLComponents(string: address.trimmingCharacters(in: .whitespacesAndNewlines)),
              let scheme = c.scheme?.lowercased(), ["https", "http"].contains(scheme),
              let host = c.host, !host.isEmpty, c.user == nil, c.password == nil,
              c.query == nil, c.fragment == nil else { throw APIError.invalidURL }
        let isLocal = host == "localhost" || host == "127.0.0.1" || host == "::1" || host.hasSuffix(".local")
        guard scheme == "https" || isLocal else { throw APIError.invalidURL }
        c.path = c.path.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        if !c.path.isEmpty { c.path = "/" + c.path }
        guard let url = c.url else { throw APIError.invalidURL }
        baseURL = url
        let config = URLSessionConfiguration.default
        config.httpCookieStorage = HTTPCookieStorage.shared
        config.httpCookieAcceptPolicy = .always
        config.httpShouldSetCookies = true
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        config.urlCache = nil
        config.timeoutIntervalForRequest = 60
        session = URLSession(configuration: config)
    }

    func get<T: Decodable>(_ path: String) async throws -> T {
        try await request(path, method: "GET", body: Optional<EmptyRequest>.none)
    }

    func send<T: Decodable, Body: Encodable>(_ path: String, method: String = "POST", body: Body) async throws -> T {
        try await request(path, method: method, body: body)
    }

    func unlock(code: String) async throws {
        _ = try await data("api/unlock", method: "POST", body: JSONEncoder().encode(UnlockRequest(code: code)))
    }

    private func request<T: Decodable, Body: Encodable>(_ path: String, method: String, body: Body?) async throws -> T {
        let encoded = try body.map { try JSONEncoder().encode($0) }
        let bytes = try await data(path, method: method, body: encoded)
        return try JSONDecoder().decode(T.self, from: bytes)
    }

    private func data(_ path: String, method: String, body: Data?) async throws -> Data {
        var request = URLRequest(url: baseURL.appendingPathComponent(path))
        request.httpMethod = method
        request.httpBody = body
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        // Native mutations provide the backend origin for its same-origin check.
        if method != "GET", var origin = URLComponents(url: baseURL, resolvingAgainstBaseURL: false) {
            origin.path = ""
            request.setValue(origin.string, forHTTPHeaderField: "Origin")
        }
        if body != nil { request.setValue("application/json", forHTTPHeaderField: "Content-Type") }
        let (bytes, response) = try await session.data(for: request)
        guard let response = response as? HTTPURLResponse else { throw APIError.invalidResponse }
        guard (200..<300).contains(response.statusCode) else {
            struct ErrorBody: Decodable { let error: String?; let message: String? }
            let error = try? JSONDecoder().decode(ErrorBody.self, from: bytes)
            let fallback = response.statusCode == 401 ? "Unlock your workspace in Settings to continue." : "The request failed (\(response.statusCode)). Please try again."
            throw APIError.response(response.statusCode, error?.error ?? error?.message ?? fallback)
        }
        return bytes
    }
}
