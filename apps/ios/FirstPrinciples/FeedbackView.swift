import SwiftUI

struct FeedbackView: View {
    let guideID: String
    @EnvironmentObject private var store: LearningStore
    @Environment(\.dismiss) private var dismiss
    @State private var clarity = ""
    @State private var length = ""
    @State private var depth = ""
    @State private var comment = ""
    @State private var isSending = false
    @State private var didSend = false
    @State private var errorMessage: String?
    // A retry after a lost response must not apply the same feedback twice.
    @State private var idempotencyKey = UUID().uuidString

    private var hasFeedback: Bool {
        !clarity.isEmpty || !length.isEmpty || !depth.isEmpty || !comment.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    var body: some View {
        NavigationStack {
            Group {
                if didSend {
                ContentUnavailableView {
                    Label("Your teacher is listening", systemImage: "checkmark.circle")
                } description: {
                    Text("Your feedback will help shape your next primer. You can review your teaching profile in Settings.")
                } actions: { Button("Done") { dismiss() }.buttonStyle(.borderedProminent) }
                } else {
                Form {
                    Section {
                        Text("About one minute. Answer any question, or simply close this form.")
                            .foregroundStyle(.secondary)
                    }
                    Section("How did this explanation work for you?") {
                        Picker("Clarity", selection: $clarity) {
                            Text("Skip").tag("")
                            Text("Confusing").tag("confusing")
                            Text("Clear").tag("clear")
                            Text("Too basic").tag("too_basic")
                        }
                        Picker("Length", selection: $length) {
                            Text("Skip").tag("")
                            Text("Too short").tag("short")
                            Text("About right").tag("right")
                            Text("Too long").tag("long")
                        }
                        Picker("Depth", selection: $depth) {
                            Text("Skip").tag("")
                            Text("Too basic").tag("basic")
                            Text("About right").tag("right")
                            Text("Too advanced").tag("advanced")
                        }
                    }
                    Section("What should the next explanation do differently?") {
                        TextField("Optional comment", text: $comment, axis: .vertical).lineLimit(3...7)
                            .onChange(of: comment) { _, value in
                                if value.count > 1200 { comment = String(value.prefix(1200)) }
                            }
                    }
                    if let errorMessage { Text(errorMessage).font(.footnote).foregroundStyle(.red) }
                    Button(isSending ? "Sending…" : "Send feedback") { submit() }
                        .disabled(!hasFeedback || isSending)
                }.disabled(isSending)
                }
            }
            .navigationTitle("A better fit")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() }.disabled(isSending) } }
        }
        .interactiveDismissDisabled(isSending)
    }

    private func submit() {
        isSending = true
        errorMessage = nil
        let trimmedComment = comment.trimmingCharacters(in: .whitespacesAndNewlines)
        let feedback = Feedback(idempotencyKey: idempotencyKey, clarity: clarity.isEmpty ? nil : clarity, length: length.isEmpty ? nil : length, depth: depth.isEmpty ? nil : depth, comment: trimmedComment.isEmpty ? nil : trimmedComment)
        Task {
            defer { isSending = false }
            do {
                try await store.sendFeedback(guideID: guideID, feedback: feedback)
                didSend = true
            } catch { errorMessage = error.localizedDescription }
        }
    }
}
