import SwiftUI

struct SettingsView: View {
    @EnvironmentObject private var store: LearningStore
    @State private var address = ""
    @State private var accessCode = ""
    @State private var isWorking = false
    @State private var showsProfile = false
    @State private var confirmsReset = false
    @State private var message: String?

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Text("Zero to One Teacher").font(.system(.title2, design: .serif))
                    Text("A teacher that learns how to explain things to you.")
                        .foregroundStyle(.secondary)
                }
                Section("Teaching workspace") {
                    TextField("Backend address", text: $address)
                        .keyboardType(.URL).textContentType(.URL)
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                    Button {
                        perform {
                            try await store.connect(address: address)
                            message = "Connected to your workspace."
                        }
                    } label: {
                        HStack { Text("Connect"); Spacer(); if isWorking { ProgressView() } }
                    }.disabled(isWorking || store.isGenerating || address.isEmpty)
                    Text("Use your hosted HTTPS address. The simulator can connect to http://localhost:5173.")
                        .font(.footnote).foregroundStyle(.secondary)
                }
                if store.bootstrap?.liveAvailable == true && store.bootstrap?.unlocked == false {
                    Section("Private workspace access") {
                        SecureField("Workspace access code", text: $accessCode)
                            .textContentType(.password)
                        Button("Unlock workspace") {
                            perform {
                                try await store.unlock(code: accessCode)
                                accessCode = ""
                                message = "Your private workspace is unlocked."
                                store.resumePendingJob()
                            }
                        }.disabled(isWorking || accessCode.isEmpty)
                        Text("Your server sets the access code. The app keeps your workspace session without storing the code.")
                            .font(.footnote).foregroundStyle(.secondary)
                    }
                }
                if let profile = store.bootstrap?.profile {
                    Section("Your teaching profile") {
                        Button("Background, goals & explanation preferences") { showsProfile = true }
                        Text("You can start learning without editing your profile. Feedback gradually helps your teacher adapt.")
                            .font(.footnote).foregroundStyle(.secondary)
                        if !profile.memories.isEmpty {
                            DisclosureGroup("Saved learning notes (\(profile.memories.count))") {
                                ForEach(profile.memories) { memory in
                                    VStack(alignment: .leading, spacing: 6) {
                                        Text(memory.topic).font(.subheadline.weight(.semibold))
                                        Text(memory.observation).font(.subheadline)
                                        Text("From \(memory.source) · \(PrimerFormat.date(memory.createdAt))")
                                            .font(.caption).foregroundStyle(.secondary)
                                    }.padding(.vertical, 6)
                                }
                            }
                        }
                        Button("Reset teaching profile", role: .destructive) { confirmsReset = true }
                            .disabled(isWorking)
                    }
                }
                if let message { Text(message).font(.footnote).foregroundStyle(PrimerTheme.teal) }
            }
            .navigationTitle("Settings")
            .onAppear { if address.isEmpty { address = store.backendAddress } }
            .sheet(isPresented: $showsProfile) {
                if let profile = store.bootstrap?.profile { ProfileEditor(profile: profile).environmentObject(store) }
            }
            .confirmationDialog("Reset your teaching profile?", isPresented: $confirmsReset, titleVisibility: .visible) {
                Button("Reset profile", role: .destructive) {
                    perform {
                        try await store.resetProfile()
                        message = "Your teaching profile has been reset."
                    }
                }
            } message: { Text("This removes saved preferences and learning notes. Your primers stay in your library.") }
        }
    }

    private func perform(_ operation: @escaping @MainActor () async throws -> Void) {
        isWorking = true
        message = nil
        Task {
            defer { isWorking = false }
            do { try await operation() }
            catch { message = error.localizedDescription }
        }
    }
}

struct ProfileEditor: View {
    @EnvironmentObject private var store: LearningStore
    @Environment(\.dismiss) private var dismiss
    @State private var background: String
    @State private var goals: String
    @State private var presentation: String
    @State private var detail: String
    @State private var isSaving = false
    @State private var errorMessage: String?

    init(profile: LearnerProfile) {
        _background = State(initialValue: profile.background)
        _goals = State(initialValue: profile.goals)
        _presentation = State(initialValue: profile.presentation)
        _detail = State(initialValue: profile.detail)
    }

    var body: some View {
        NavigationStack {
            Form {
                Section("What should your teacher know?") {
                    TextField("Your background", text: $background, axis: .vertical).lineLimit(3...8)
                    TextField("Your learning goals", text: $goals, axis: .vertical).lineLimit(3...6)
                }
                Section("Explanation preferences") {
                    Picker("Format", selection: $presentation) {
                        Text("Balanced").tag("balanced")
                        Text("Visual explanations").tag("visual")
                        Text("Concrete examples").tag("examples")
                        Text("Mathematical explanations").tag("mathematical")
                    }
                    Picker("Detail", selection: $detail) {
                        Text("Concise").tag("concise")
                        Text("Balanced").tag("balanced")
                        Text("More depth").tag("deep")
                    }
                    Text("These are preferences. Your teacher also considers the topic and your feedback.")
                        .font(.footnote).foregroundStyle(.secondary)
                }
                if let errorMessage { Text(errorMessage).foregroundStyle(.red).font(.footnote) }
            }
            .navigationTitle("Your teaching profile")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(isSaving) }
                ToolbarItem(placement: .confirmationAction) {
                    Button(isSaving ? "Saving…" : "Save") {
                        isSaving = true
                        errorMessage = nil
                        Task {
                            defer { isSaving = false }
                            do {
                                try await store.updateProfile(ProfileUpdate(background: background, goals: goals, presentation: presentation, detail: detail))
                                dismiss()
                            } catch { errorMessage = error.localizedDescription }
                        }
                    }.disabled(isSaving || background.count > 800 || goals.count > 800)
                }
            }
            .onChange(of: background) { _, value in if value.count > 800 { background = String(value.prefix(800)) } }
            .onChange(of: goals) { _, value in if value.count > 800 { goals = String(value.prefix(800)) } }
            .interactiveDismissDisabled(isSaving)
        }
    }
}
