import SwiftUI

struct HomeView: View {
    @EnvironmentObject private var store: LearningStore
    @State private var query = ""
    @State private var minutes = 25
    @FocusState private var isPromptFocused: Bool

    private var canGenerate: Bool {
        store.bootstrap?.liveAvailable == true && store.bootstrap?.unlocked == true && !store.isGenerating
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 26) {
                    VStack(alignment: .leading, spacing: 14) {
                        Label("ZERO TO ONE TEACHER", systemImage: "circle.hexagongrid")
                            .font(.caption.weight(.semibold)).tracking(2).foregroundStyle(PrimerTheme.teal)
                        Text("A little time.\nA deeper understanding.")
                            .font(.system(.largeTitle, design: .serif).weight(.medium))
                            .accessibilityAddTraits(.isHeader)
                        Text("Ask a question. Build a useful mental model in 30 minutes or less.")
                            .foregroundStyle(.secondary)
                    }

                    PrimerCard {
                        VStack(alignment: .leading, spacing: 16) {
                            TextField("What do you want to learn about?", text: $query, axis: .vertical)
                                .font(.title3).lineLimit(3...7).focused($isPromptFocused)
                                .onChange(of: query) { _, newValue in
                                    if newValue.count > 1000 { query = String(newValue.prefix(1000)) }
                                }
                            Divider()
                            HStack {
                                Label("Reading budget", systemImage: "clock").font(.subheadline)
                                Spacer()
                                Picker("Reading budget", selection: $minutes) {
                                    ForEach([10, 20, 25, 30], id: \.self) { Text("\($0) min").tag($0) }
                                }.pickerStyle(.menu)
                            }
                            Button {
                                isPromptFocused = false
                                store.create(query: query, minutes: minutes)
                            } label: {
                                Label("Build my primer", systemImage: "arrow.up.right")
                                    .font(.headline).frame(maxWidth: .infinity).padding(.vertical, 8)
                            }
                            .buttonStyle(.borderedProminent)
                            .disabled(!canGenerate || query.trimmingCharacters(in: .whitespacesAndNewlines).count < 3)
                        }
                    }

                    if store.isGenerating || store.activeJob != nil {
                        GenerationProgress()
                    }
                    if let bootstrap = store.bootstrap {
                        if bootstrap.liveAvailable && !bootstrap.unlocked {
                            Label("Unlock live generation in Settings to create a personal primer. Samples are ready below.", systemImage: "lock")
                                .font(.subheadline).foregroundStyle(.secondary)
                        } else if !bootstrap.liveAvailable {
                            Text("Live generation is not configured yet. Explore a complete sample below.")
                                .font(.subheadline).foregroundStyle(.secondary)
                        }
                        if !bootstrap.samples.isEmpty {
                            Text("Start with a question")
                                .font(.system(.title2, design: .serif)).accessibilityAddTraits(.isHeader)
                            ForEach(bootstrap.samples) { sample in
                                Button {
                                    isPromptFocused = false
                                    store.create(query: sample.query, minutes: minutes, sample: true)
                                } label: {
                                    PrimerCard {
                                        VStack(alignment: .leading, spacing: 9) {
                                            Text(sample.title).font(.headline)
                                            Text(sample.description).font(.subheadline).foregroundStyle(.secondary)
                                            Label("Read sample", systemImage: "arrow.right").font(.caption.weight(.semibold)).foregroundStyle(PrimerTheme.teal)
                                        }
                                    }
                                }
                                .buttonStyle(.plain)
                                .disabled(store.isGenerating)
                            }
                        }
                    } else {
                        VStack(alignment: .leading, spacing: 12) {
                            Text("Connect your teaching workspace in Settings, then start with any question.")
                                .font(.subheadline).foregroundStyle(.secondary)
                            Button("Retry connection") { Task { await store.refresh() } }
                                .disabled(store.isLoading)
                        }
                    }
                    Text("No onboarding required. Your feedback helps the next explanation fit you better.")
                        .font(.footnote).foregroundStyle(.secondary)
                }
                .frame(maxWidth: 700, alignment: .leading)
                .padding(24)
                .frame(maxWidth: .infinity)
            }
            .background(PrimerTheme.paper)
            .foregroundStyle(PrimerTheme.ink)
            .navigationBarTitleDisplayMode(.inline)
            .refreshable { await store.refresh() }
        }
    }
}

struct GenerationProgress: View {
    @EnvironmentObject private var store: LearningStore
    var body: some View {
        PrimerCard {
            VStack(alignment: .leading, spacing: 12) {
                HStack {
                    if store.isGenerating { ProgressView() }
                    Text(store.activeJob?.status.capitalized ?? "Starting your primer")
                        .font(.headline)
                }
                Text(store.activeJob?.message ?? "Your teaching plan is taking shape.")
                    .font(.subheadline).foregroundStyle(.secondary)
                if store.isGenerating {
                    Text("You can leave the app. Your primer will continue in your workspace.")
                        .font(.footnote).foregroundStyle(.secondary)
                } else if store.activeJob?.isTerminal == false {
                    Button("Resume progress") { store.resumePendingJob() }
                }
            }
        }
        .accessibilityElement(children: .combine)
    }
}

struct LibraryView: View {
    @EnvironmentObject private var store: LearningStore
    var body: some View {
        NavigationStack {
            List {
                if let guides = store.bootstrap?.guides, !guides.isEmpty {
                    ForEach(guides) { guide in
                        Button { Task { await store.openGuide(id: guide.id) } } label: {
                            VStack(alignment: .leading, spacing: 8) {
                                Text(guide.title).font(.system(.headline, design: .serif)).foregroundStyle(PrimerTheme.ink)
                                Text(guide.subtitle).font(.subheadline).foregroundStyle(.secondary)
                                Text("\(guide.minutes) min · \(PrimerFormat.date(guide.createdAt))\(guide.mode == "sample" ? " · Sample" : "")")
                                    .font(.caption).foregroundStyle(PrimerTheme.teal)
                            }.padding(.vertical, 7)
                        }.disabled(store.isOpeningGuide)
                    }
                } else {
                    ContentUnavailableView("Your learning library", systemImage: "books.vertical", description: Text("Primers you create or open will appear here."))
                        .listRowBackground(Color.clear)
                }
                if store.isOpeningGuide { ProgressView("Opening primer…") }
            }
            .scrollContentBackground(.hidden)
            .background(PrimerTheme.paper)
            .navigationTitle("Your library")
            .refreshable { await store.refresh() }
        }
    }
}
