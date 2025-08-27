class NoterApp {
  constructor() {
    this.isRecording = false;
    this.recognition = null;
    this.transcription = "";
    this.notecards = [];
    this.currentSession = null;
    this.sessionTranscription = ""; // New: accumulates all transcription during a session

    this.initializeElements();
    this.loadFromLocalStorage(); // Load saved data first
    this.initializeSpeechRecognition();
    this.bindEvents();
    this.renderNotecards(); // Render saved notecards
  }

  initializeElements() {
    this.startBtn = document.getElementById("startBtn");
    this.stopBtn = document.getElementById("stopBtn");
    this.exportBtn = document.getElementById("exportBtn");
    this.clearBtn = document.getElementById("clearBtn");
    this.conversationModeBtn = document.getElementById("conversationModeBtn");
    this.clearStorageBtn = document.getElementById("clearStorageBtn");
    this.statusText = document.getElementById("statusText");
    this.recordingIndicator = document.getElementById("recordingIndicator");
    this.transcriptionText = document.getElementById("transcriptionText");
    this.notecardsContainer = document.getElementById("notecards");
    this.wordCount = document.getElementById("wordCount");
    this.charCount = document.getElementById("charCount");
    this.liveIndicator = document.getElementById("liveIndicator");
  }

  initializeSpeechRecognition() {
    if ("webkitSpeechRecognition" in window || "SpeechRecognition" in window) {
      const SpeechRecognition =
        window.SpeechRecognition || window.webkitSpeechRecognition;
      this.recognition = new SpeechRecognition();

      // Enhanced settings for multi-speaker scenarios
      this.recognition.continuous = true;
      this.recognition.interimResults = true;
      this.recognition.lang = "en-US";

      // Better handling of multiple voices and conversation
      this.recognition.maxAlternatives = 3; // Get multiple recognition options
      this.recognition.continuous = true; // Keep listening continuously

      // Add conversation mode settings
      this.conversationMode = true;
      this.lastSpeechTime = Date.now();
      this.speechGapThreshold = 2000; // 2 seconds gap to detect speaker change
      this.confusionThreshold = 3; // Number of rapid errors before pausing
      this.errorCount = 0;

      this.recognition.onstart = () => {
        this.isRecording = true;
        this.updateUI();
        this.statusText.textContent =
          "Recording... Speak now! (Conversation Mode)";
      };

      this.recognition.onresult = (event) => {
        let interimTranscript = "";
        let finalTranscript = "";

        for (let i = event.resultIndex; i < event.results.length; i++) {
          const transcript = event.results[i][0].transcript;
          if (event.results[i].isFinal) {
            finalTranscript += transcript;
          } else {
            interimTranscript += transcript;
          }
        }

        if (finalTranscript) {
          // Reset error count on successful transcription
          this.errorCount = 0;
          this.lastSpeechTime = Date.now();

          // Accumulate all transcription during the session
          this.sessionTranscription += finalTranscript + " ";
          this.transcription += finalTranscript + " ";
        }

        // Show enhanced live transcription display
        this.showLiveTranscription(interimTranscript, finalTranscript);

        // Update stats
        this.updateStats();
      };

      this.recognition.onerror = (event) => {
        console.error("Speech recognition error:", event.error);

        // Smart error handling for conversation mode
        if (this.conversationMode) {
          this.errorCount++;

          if (this.errorCount >= this.confusionThreshold) {
            // Too many errors - pause and restart
            this.statusText.textContent =
              "Multiple voices detected - adjusting recognition...";
            this.pauseAndRestartRecognition();
          } else {
            // Single error - show warning but continue
            this.statusText.textContent = `Voice confusion detected (${this.errorCount}/${this.confusionThreshold}) - continuing...`;
          }
        } else {
          this.statusText.textContent = `Error: ${event.error}`;
          this.stopRecording();
        }
      };

      this.recognition.onend = () => {
        if (this.isRecording) {
          // Smart restart with delay for conversation mode
          if (this.conversationMode) {
            setTimeout(() => {
              try {
                this.recognition.start();
                this.statusText.textContent =
                  "Recognition resumed - continue speaking";
              } catch (error) {
                console.error("Error restarting recognition:", error);
                this.statusText.textContent =
                  "Error restarting - please try again";
              }
            }, 1000); // 1 second delay to let voices settle
          } else {
            // Immediate restart for normal mode
            this.recognition.start();
          }
        }
      };
    } else {
      this.statusText.textContent =
        "Speech recognition not supported in this browser";
      this.startBtn.disabled = true;
    }
  }

  bindEvents() {
    this.startBtn.addEventListener("click", () => this.startRecording());
    this.stopBtn.addEventListener("click", () => this.stopRecording());
    this.exportBtn.addEventListener("click", () => this.exportToPDF());
    this.clearBtn.addEventListener("click", () => this.clearAll());
    this.conversationModeBtn.addEventListener("click", () =>
      this.toggleConversationMode()
    );
    this.clearStorageBtn.addEventListener("click", () =>
      this.clearLocalStorage()
    );
  }

  startRecording() {
    if (!this.recognition) {
      alert(
        "Speech recognition is not supported in your browser. Please use Chrome or Edge."
      );
      return;
    }

    try {
      this.currentSession = {
        startTime: new Date(),
        id: Date.now(),
      };

      // Reset session transcription for new recording session
      this.sessionTranscription = "";

      this.recognition.start();
      this.statusText.textContent = "Starting recording...";
    } catch (error) {
      console.error("Error starting recording:", error);
      this.statusText.textContent =
        "Error starting recording. Please check microphone permissions.";
    }
  }

  stopRecording() {
    if (this.recognition) {
      this.recognition.stop();
    }

    this.isRecording = false;
    this.updateUI();
    this.statusText.textContent = "Recording stopped";

    if (this.currentSession) {
      this.currentSession.endTime = new Date();
      this.currentSession.duration =
        this.currentSession.endTime - this.currentSession.startTime;

      // Create one consolidated notecard with all session content
      if (this.sessionTranscription.trim()) {
        this.createSessionNotecard();
      }
    }

    // Clear the transcription box and reset transcription for next session
    this.transcription = "";
    this.updateTranscriptionDisplay();
  }

  updateUI() {
    this.startBtn.disabled = this.isRecording;
    this.stopBtn.disabled = !this.isRecording;
    this.recordingIndicator.classList.toggle("hidden", !this.isRecording);

    // Update live indicator
    if (this.liveIndicator) {
      if (this.isRecording) {
        this.liveIndicator.classList.add("recording");
      } else {
        this.liveIndicator.classList.remove("recording");
      }
    }
  }

  updateTranscriptionDisplay() {
    if (this.transcription.trim()) {
      this.transcriptionText.innerHTML = this.transcription.replace(
        /\n/g,
        "<br>"
      );
    } else {
      this.transcriptionText.innerHTML =
        '<div class="placeholder">Start recording to see your transcription here...</div>';
    }

    this.updateStats();
  }

  // Enhanced method to show live transcription with better visual feedback
  showLiveTranscription(interimTranscript, finalTranscript) {
    let displayHTML = "";

    // Show existing transcription
    if (this.transcription.trim()) {
      displayHTML +=
        '<span style="color: #333;">' +
        this.transcription.replace(/\n/g, "<br>") +
        "</span> ";
    }

    if (finalTranscript) {
      // Add final transcription with a subtle highlight
      displayHTML +=
        '<span style="color: #333; background: rgba(76, 175, 80, 0.1); padding: 2px 4px; border-radius: 3px;">' +
        finalTranscript.replace(/\n/g, "<br>") +
        "</span> ";
    }

    if (interimTranscript.trim()) {
      // Show interim results with prominent styling to indicate live transcription
      displayHTML +=
        '<span style="color: #667eea; font-weight: 600; background: linear-gradient(90deg, rgba(102, 126, 234, 0.15), rgba(102, 126, 234, 0.05)); padding: 4px 8px; border-radius: 6px; border-left: 4px solid #667eea; box-shadow: 0 2px 8px rgba(102, 126, 234, 0.2); animation: pulse-glow 1.5s ease-in-out infinite alternate;">' +
        interimTranscript +
        '<span style="color: #667eea; margin-left: 2px; animation: blink 1s infinite;">|</span></span>';
    }

    if (displayHTML) {
      this.transcriptionText.innerHTML = displayHTML;
    }
  }

  showInterimResults(interimTranscript) {
    if (this.transcription.trim()) {
      this.transcriptionText.innerHTML =
        this.transcription.replace(/\n/g, "<br>") +
        '<span style="color: #667eea; font-style: italic; font-weight: 500; background: rgba(102, 126, 234, 0.1); padding: 2px 6px; border-radius: 4px; border-left: 3px solid #667eea;">' +
        interimTranscript +
        "</span>";
    } else if (interimTranscript.trim()) {
      // Show interim results even when no final transcription yet
      this.transcriptionText.innerHTML =
        '<span style="color: #667eea; font-style: italic; font-weight: 500; background: rgba(102, 126, 234, 0.1); padding: 2px 6px; border-radius: 4px; border-left: 3px solid #667eea;">' +
        interimTranscript +
        "</span>";
    }
  }

  updateStats() {
    const words = this.transcription.trim()
      ? this.transcription.trim().split(/\s+/).length
      : 0;
    const chars = this.transcription.length;

    this.wordCount.textContent = `${words} words`;
    this.charCount.textContent = `${chars} characters`;
  }

  createNotecard(content) {
    if (!content.trim()) return;

    const notecard = {
      id: Date.now(),
      content: content.trim(),
      timestamp: new Date().toLocaleTimeString(),
      sessionId: this.currentSession?.id,
    };

    this.notecards.push(notecard);
    this.renderNotecards();
  }

  // New method to create a consolidated notecard for the entire session
  createSessionNotecard() {
    if (!this.sessionTranscription.trim()) return;

    const sessionNotecard = {
      id: Date.now(),
      content: this.sessionTranscription.trim(),
      timestamp: `${this.currentSession.startTime.toLocaleTimeString()} - ${this.currentSession.endTime.toLocaleTimeString()}`,
      sessionId: this.currentSession.id,
      sessionDuration: Math.round(this.currentSession.duration / 1000),
      wordCount: this.sessionTranscription.trim().split(/\s+/).length,
      charCount: this.sessionTranscription.length,
    };

    this.notecards.push(sessionNotecard);
    this.renderNotecards();
    this.saveToLocalStorage(); // Save after creating new notecard

    // Clear session transcription for next session
    this.sessionTranscription = "";
  }

  // Smart pause and restart for conversation mode
  pauseAndRestartRecognition() {
    if (!this.recognition || !this.isRecording) return;

    try {
      this.recognition.stop();
      this.errorCount = 0; // Reset error count

      // Wait for voices to settle, then restart
      setTimeout(() => {
        if (this.isRecording) {
          try {
            this.recognition.start();
            this.statusText.textContent =
              "Recognition adjusted - continue speaking";
          } catch (error) {
            console.error("Error restarting after pause:", error);
            this.statusText.textContent = "Error restarting - please try again";
          }
        }
      }, 2000); // 2 second pause to let conversation settle
    } catch (error) {
      console.error("Error pausing recognition:", error);
    }
  }

  // Toggle conversation mode on/off
  toggleConversationMode() {
    this.conversationMode = !this.conversationMode;

    if (this.conversationMode) {
      this.conversationModeBtn.innerHTML =
        '<i class="fas fa-users"></i> Conversation Mode: ON';
      this.conversationModeBtn.classList.remove("btn-secondary");
      this.conversationModeBtn.classList.add("btn-info");
      this.statusText.textContent =
        "Conversation mode enabled - better for multiple speakers";
    } else {
      this.conversationModeBtn.innerHTML =
        '<i class="fas fa-user"></i> Conversation Mode: OFF';
      this.conversationModeBtn.classList.remove("btn-info");
      this.conversationModeBtn.classList.add("btn-secondary");
      this.statusText.textContent =
        "Single speaker mode - optimized for one voice";
    }

    // Reset error count when switching modes
    this.errorCount = 0;
    this.saveToLocalStorage(); // Save conversation mode preference
  }

  // Save data to local storage
  saveToLocalStorage() {
    try {
      const dataToSave = {
        notecards: this.notecards,
        conversationMode: this.conversationMode,
        lastSaved: new Date().toISOString(),
      };

      localStorage.setItem("noterAppData", JSON.stringify(dataToSave));
      console.log("Data saved to local storage");
    } catch (error) {
      console.error("Error saving to local storage:", error);
    }
  }

  // Load data from local storage
  loadFromLocalStorage() {
    try {
      const savedData = localStorage.getItem("noterAppData");

      if (savedData) {
        const parsedData = JSON.parse(savedData);

        // Load notecards
        if (parsedData.notecards && Array.isArray(parsedData.notecards)) {
          this.notecards = parsedData.notecards;
          console.log(
            `Loaded ${this.notecards.length} notecards from local storage`
          );
        }

        // Load conversation mode preference
        if (typeof parsedData.conversationMode === "boolean") {
          this.conversationMode = parsedData.conversationMode;
          // Update button display if conversation mode was off
          if (!this.conversationMode && this.conversationModeBtn) {
            this.conversationModeBtn.innerHTML =
              '<i class="fas fa-user"></i> Conversation Mode: OFF';
            this.conversationModeBtn.classList.remove("btn-info");
            this.conversationModeBtn.classList.add("btn-secondary");
          }
        }

        // Show last saved info
        if (parsedData.lastSaved) {
          const lastSaved = new Date(parsedData.lastSaved);
          const timeAgo = this.getTimeAgo(lastSaved);
          this.statusText.textContent = `Ready to record (Last saved: ${timeAgo})`;
        }
      }
    } catch (error) {
      console.error("Error loading from local storage:", error);
      // If there's an error, start with default settings
      this.notecards = [];
      this.conversationMode = true;
    }
  }

  // Helper method to get time ago string
  getTimeAgo(date) {
    const now = new Date();
    const diffInSeconds = Math.floor((now - date) / 1000);

    if (diffInSeconds < 60) {
      return "just now";
    } else if (diffInSeconds < 3600) {
      const minutes = Math.floor(diffInSeconds / 60);
      return `${minutes} minute${minutes > 1 ? "s" : ""} ago`;
    } else if (diffInSeconds < 86400) {
      const hours = Math.floor(diffInSeconds / 3600);
      return `${hours} hour${hours > 1 ? "s" : ""} ago`;
    } else {
      const days = Math.floor(diffInSeconds / 86400);
      return `${days} day${days > 1 ? "s" : ""} ago`;
    }
  }

  // Clear local storage completely
  clearLocalStorage() {
    if (
      confirm(
        "Are you sure you want to clear all saved data? This will remove all notecards and settings permanently. This action cannot be undone."
      )
    ) {
      try {
        localStorage.removeItem("noterAppData");
        this.notecards = [];
        this.conversationMode = true;
        this.transcription = "";
        this.sessionTranscription = "";
        this.currentSession = null;

        // Reset UI
        this.renderNotecards();
        this.updateTranscriptionDisplay();
        this.updateUI();

        // Reset conversation mode button
        this.conversationModeBtn.innerHTML =
          '<i class="fas fa-users"></i> Conversation Mode: ON';
        this.conversationModeBtn.classList.remove("btn-secondary");
        this.conversationModeBtn.classList.add("btn-info");

        this.statusText.textContent = "Local storage cleared - Ready to record";
        console.log("Local storage cleared successfully");
      } catch (error) {
        console.error("Error clearing local storage:", error);
        this.statusText.textContent =
          "Error clearing storage. Please try again.";
      }
    }
  }

  renderNotecards() {
    if (this.notecards.length === 0) {
      this.notecardsContainer.innerHTML =
        '<div class="placeholder">Your notecards will appear here as you record...</div>';
      return;
    }

    this.notecardsContainer.innerHTML = this.notecards
      .map(
        (notecard) => `
            <div class="notecard" data-id="${notecard.id}">
                <div class="notecard-header">
                    <span class="notecard-timestamp">${
                      notecard.timestamp
                    }</span>
                                         <div class="notecard-actions">
                         <button class="edit-btn" onclick="app.editNotecard(${
                           notecard.id
                         })" title="Edit">
                             <i class="fas fa-edit"></i>
                         </button>
                         <button class="export-btn" onclick="app.exportSingleNotecard(${
                           notecard.id
                         })" title="Export to PDF">
                             <i class="fas fa-download"></i>
                         </button>
                         <button class="delete-btn" onclick="app.deleteNotecard(${
                           notecard.id
                         })" title="Delete">
                             <i class="fas fa-trash"></i>
                         </button>
                     </div>
                </div>
                <div class="notecard-content">${notecard.content}</div>
                ${
                  notecard.sessionDuration
                    ? `
                    <div class="notecard-session-info">
                        <span class="session-duration">⏱️ ${notecard.sessionDuration}s</span>
                        <span class="session-stats">📝 ${notecard.wordCount} words • ${notecard.charCount} chars</span>
                    </div>
                `
                    : ""
                }
            </div>
        `
      )
      .join("");
  }

  editNotecard(id) {
    const notecard = this.notecards.find((n) => n.id === id);
    if (!notecard) return;

    const newContent = prompt("Edit notecard content:", notecard.content);
    if (newContent !== null && newContent.trim() !== "") {
      notecard.content = newContent.trim();
      this.renderNotecards();
      this.saveToLocalStorage(); // Save after editing
    }
  }

  deleteNotecard(id) {
    if (confirm("Are you sure you want to delete this notecard?")) {
      this.notecards = this.notecards.filter((n) => n.id !== id);
      this.renderNotecards();
      this.saveToLocalStorage(); // Save after deleting
    }
  }

  // Export a single notecard to PDF
  async exportSingleNotecard(id) {
    const notecard = this.notecards.find((n) => n.id === id);
    if (!notecard) return;

    // Check if jsPDF is available
    if (typeof window.jsPDF === "undefined") {
      this.statusText.textContent =
        "PDF library not loaded. Please refresh the page and try again.";
      console.error("jsPDF is not available");
      return;
    }

    try {
      this.statusText.textContent = "Generating PDF for single notecard...";

      // Create PDF directly with jsPDF (no html2canvas)
      const pdf = new jsPDF("p", "mm", "a4");

      // Set font and size
      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(20);

      // Add title
      pdf.text("Noter - Single Notecard", 105, 25, { align: "center" });

      // Add generation date
      pdf.setFont("helvetica", "normal");
      pdf.setFontSize(12);
      pdf.text(
        `Generated on ${new Date().toLocaleDateString()} at ${new Date().toLocaleTimeString()}`,
        105,
        35,
        { align: "center" }
      );

      // Add separator line
      pdf.line(20, 45, 190, 45);

      // Add notecard content
      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(14);
      pdf.text("Notecard", 20, 60);

      pdf.setFont("helvetica", "normal");
      pdf.setFontSize(10);
      pdf.text(`Timestamp: ${notecard.timestamp}`, 20, 70);

      // Add content with word wrapping
      const contentLines = this.splitTextToSize(notecard.content, 170);
      let yPosition = 85;

      pdf.setFont("helvetica", "normal");
      pdf.setFontSize(12);

      contentLines.forEach((line) => {
        if (yPosition > 270) {
          pdf.addPage();
          yPosition = 20;
        }
        pdf.text(line, 20, yPosition);
        yPosition += 7;
      });

      // Add session info if available
      if (notecard.sessionDuration) {
        yPosition += 10;
        if (yPosition > 270) {
          pdf.addPage();
          yPosition = 20;
        }

        pdf.setFont("helvetica", "bold");
        pdf.setFontSize(10);
        pdf.text("Session Info:", 20, yPosition);

        yPosition += 7;
        pdf.setFont("helvetica", "normal");
        pdf.setFontSize(9);
        pdf.text(
          `Duration: ${notecard.sessionDuration}s • Words: ${notecard.wordCount} • Characters: ${notecard.charCount}`,
          20,
          yPosition
        );
      }

      // Download PDF
      const filename = `notecard-${id}-${new Date()
        .toISOString()
        .slice(0, 19)
        .replace(/:/g, "-")}.pdf`;
      pdf.save(filename);

      this.statusText.textContent =
        "Single notecard PDF exported successfully!";
      setTimeout(() => {
        this.statusText.textContent = this.isRecording
          ? "Recording... Speak now!"
          : "Ready to record";
      }, 3000);
    } catch (error) {
      console.error("Error generating single notecard PDF:", error);
      this.statusText.textContent = "Error generating PDF. Please try again.";
    }
  }

  async exportToPDF() {
    if (this.notecards.length === 0) {
      alert("No notecards to export. Please record some content first.");
      return;
    }

    // Check if jsPDF is available
    if (typeof window.jsPDF === "undefined") {
      this.statusText.textContent =
        "PDF library not loaded. Please refresh the page and try again.";
      console.error("jsPDF is not available");
      return;
    }

    try {
      this.statusText.textContent = "Generating PDF...";

      // Create PDF directly with jsPDF (no html2canvas)
      const pdf = new jsPDF("p", "mm", "a4");

      // Set font and size for title
      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(20);

      // Add title
      pdf.text("Lecture Notes", 105, 25, { align: "center" });

      // Add generation date
      pdf.setFont("helvetica", "normal");
      pdf.setFontSize(12);
      pdf.text(
        `Generated on ${new Date().toLocaleDateString()} at ${new Date().toLocaleTimeString()}`,
        105,
        35,
        { align: "center" }
      );

      // Add separator line
      pdf.line(20, 45, 190, 45);

      let yPosition = 60;
      let pageNumber = 1;

      // Add each notecard
      this.notecards.forEach((notecard, index) => {
        // Check if we need a new page
        if (yPosition > 250) {
          pdf.addPage();
          pageNumber++;
          yPosition = 20;
        }

        // Add notecard header
        pdf.setFont("helvetica", "bold");
        pdf.setFontSize(14);
        pdf.text(`Notecard ${index + 1}`, 20, yPosition);

        pdf.setFont("helvetica", "normal");
        pdf.setFontSize(10);
        pdf.text(`Timestamp: ${notecard.timestamp}`, 20, yPosition + 8);

        // Add content with word wrapping
        const contentLines = this.splitTextToSize(notecard.content, 170);
        yPosition += 20;

        pdf.setFont("helvetica", "normal");
        pdf.setFontSize(11);

        contentLines.forEach((line) => {
          if (yPosition > 270) {
            pdf.addPage();
            pageNumber++;
            yPosition = 20;
          }
          pdf.text(line, 20, yPosition);
          yPosition += 6;
        });

        // Add session info if available
        if (notecard.sessionDuration) {
          yPosition += 8;
          if (yPosition > 270) {
            pdf.addPage();
            pageNumber++;
            yPosition = 20;
          }

          pdf.setFont("helvetica", "bold");
          pdf.setFontSize(9);
          pdf.text("Session Info:", 20, yPosition);

          yPosition += 6;
          pdf.setFont("helvetica", "normal");
          pdf.setFontSize(8);
          pdf.text(
            `Duration: ${notecard.sessionDuration}s • Words: ${notecard.wordCount} • Characters: ${notecard.charCount}`,
            20,
            yPosition
          );
        }

        yPosition += 20; // Space between notecards
      });

      // Add summary on a new page
      pdf.addPage();
      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(16);
      pdf.text("Summary", 20, 25);

      pdf.setFont("helvetica", "normal");
      pdf.setFontSize(12);
      pdf.text(`Total Notecards: ${this.notecards.length}`, 20, 40);
      pdf.text(`Total Words: ${this.wordCount.textContent}`, 20, 50);
      pdf.text(`Total Characters: ${this.charCount.textContent}`, 20, 60);

      if (this.currentSession) {
        pdf.text(
          `Session Duration: ${Math.round(
            this.currentSession.duration / 1000
          )} seconds`,
          20,
          70
        );
      }

      // Download PDF
      const filename = `lecture-notes-${new Date()
        .toISOString()
        .slice(0, 19)
        .replace(/:/g, "-")}.pdf`;
      pdf.save(filename);

      this.statusText.textContent = "PDF exported successfully!";
      setTimeout(() => {
        this.statusText.textContent = this.isRecording
          ? "Recording... Speak now!"
          : "Ready to record";
      }, 3000);
    } catch (error) {
      console.error("Error generating PDF:", error);
      this.statusText.textContent = "Error generating PDF. Please try again.";
    }
  }

  // Helper method to split text into lines that fit within a given width
  splitTextToSize(text, maxWidth) {
    const words = text.split(" ");
    const lines = [];
    let currentLine = "";

    words.forEach((word) => {
      const testLine = currentLine + (currentLine ? " " : "") + word;
      // Rough estimation: each character is about 2mm wide in 11pt font
      const estimatedWidth = testLine.length * 2;

      if (estimatedWidth > maxWidth && currentLine) {
        lines.push(currentLine);
        currentLine = word;
      } else {
        currentLine = testLine;
      }
    });

    if (currentLine) {
      lines.push(currentLine);
    }

    return lines;
  }

  clearAll() {
    if (
      confirm(
        "Are you sure you want to clear the transcription box? This will only clear the current live transcription, not your saved notecards."
      )
    ) {
      this.transcription = "";
      this.sessionTranscription = "";
      this.currentSession = null;
      this.updateTranscriptionDisplay();
      this.updateStats();
      this.statusText.textContent =
        "Transcription box cleared - notecards preserved";
    }
  }
}

// Initialize the app when the page loads
document.addEventListener("DOMContentLoaded", () => {
  window.app = new NoterApp();
});

// Handle page visibility changes to pause/resume recording
document.addEventListener("visibilitychange", () => {
  if (document.hidden && window.app && window.app.isRecording) {
    window.app.stopRecording();
  }

  // Save data when page becomes hidden
  if (document.hidden && window.app) {
    window.app.saveToLocalStorage();
  }
});

// Save data before page unload
window.addEventListener("beforeunload", () => {
  if (window.app) {
    window.app.saveToLocalStorage();
  }
});

// Auto-save every 30 seconds while recording
setInterval(() => {
  if (window.app && window.app.isRecording) {
    window.app.saveToLocalStorage();
  }
}, 30000);
