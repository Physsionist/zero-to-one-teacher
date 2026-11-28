import SwiftUI

@MainActor
final class LearningStore: ObservableObject {
    @Published private(set) var bootstrap: Bootstrap?
    @Published private(set) var activeJob: GenerationJob?
    @Published var selectedGuide: Guide?
    @Published var errorMessage: String?
    @Published private(set) var isLoading = false
    @Published private(set) var isGenerating = false
    @Published private(set) var isOpeningGuide = false
    @Published private(set) var backendAddress: String
    private var generationTask: Task<Void, Never>?

    init() { backendAddress = UserDefaults.standard.string(forKey: "backendAddress") ?? "http://localhost:5173" }
    private func client() throws -> APIClient { try APIClient(address: backendAddress) }

    func refresh() async {
        isLoading = true
        defer { isLoading = false }
        do { bootstrap = try await client().get("api/bootstrap") }
        catch { errorMessage = error.localizedDescription }
    }

    func connect(address: String) async throws {
        let candidate = try APIClient(address: address)
        let result: Bootstrap = try await candidate.get("api/bootstrap")
        generationTask?.cancel()
        isGenerating = false
        activeJob = nil
        selectedGuide = nil
        backendAddress = address.trimmingCharacters(in: .whitespacesAndNewlines)
        UserDefaults.standard.set(backendAddress, forKey: "backendAddress")
        bootstrap = result
    }

    func unlock(code: String) async throws {
        try await client().unlock(code: code)
        bootstrap = try await client().get("api/bootstrap")
    }

    func openGuide(id: String) async {
        guard !isOpeningGuide else { return }
        isOpeningGuide = true
        defer { isOpeningGuide = false }
        do { selectedGuide = try await client().get("api/guides/\(id)") }
        catch { errorMessage = error.localizedDescription }
    }

    func create(query: String, minutes: Int, sample: Bool = false, parentGuideID: String? = nil, instruction: String? = nil) {
        guard !isGenerating else { return }
        isGenerating = true
        activeJob = nil
        generationTask = Task {
            defer { isGenerating = false }
            do {
                let api = try client()
                let request = CreateGuide(query: query.trimmingCharacters(in: .whitespacesAndNewlines), minutes: minutes, mode: sample ? "sample" : "live", parentGuideId: parentGuideID, instruction: instruction)
                let response: CreateResponse = try await api.send("api/guides", body: request)
                UserDefaults.standard.set(response.jobId, forKey: "pendingJob")
                UserDefaults.standard.set(backendAddress, forKey: "pendingJobBackend")
                try await poll(id: response.jobId, api: api)
            } catch is CancellationError {
                // The server job continues. A later launch resumes observation.
            } catch { errorMessage = error.localizedDescription }
        }
    }

    func resumePendingJob() {
        guard !isGenerating, let id = UserDefaults.standard.string(forKey: "pendingJob"),
              UserDefaults.standard.string(forKey: "pendingJobBackend") == backendAddress else { return }
        isGenerating = true
        generationTask = Task {
            defer { isGenerating = false }
            do { try await poll(id: id, api: client()) }
            catch is CancellationError { }
            catch { errorMessage = error.localizedDescription }
        }
    }

    private func poll(id: String, api: APIClient) async throws {
        while !Task.isCancelled {
            let job: GenerationJob = try await api.get("api/jobs/\(id)")
            activeJob = job
            if job.isTerminal {
                UserDefaults.standard.removeObject(forKey: "pendingJob")
                UserDefaults.standard.removeObject(forKey: "pendingJobBackend")
                if job.status == "ready", let guideID = job.guideId {
                    selectedGuide = try await api.get("api/guides/\(guideID)")
                    bootstrap = try await api.get("api/bootstrap")
                } else { throw APIError.response(422, job.error ?? job.message) }
                return
            }
            try await Task.sleep(nanoseconds: 2_000_000_000)
        }
        throw CancellationError()
    }

    func sendFeedback(guideID: String, feedback: Feedback) async throws {
        let _: ProfileResponse = try await client().send("api/guides/\(guideID)/feedback", body: feedback)
        bootstrap = try await client().get("api/bootstrap")
    }

    func updateProfile(_ update: ProfileUpdate) async throws {
        let _: ProfileResponse = try await client().send("api/profile", method: "PATCH", body: update)
        bootstrap = try await client().get("api/bootstrap")
    }

    func resetProfile() async throws {
        let _: ProfileResponse = try await client().send("api/profile", method: "DELETE", body: EmptyRequest())
        bootstrap = try await client().get("api/bootstrap")
    }
}
