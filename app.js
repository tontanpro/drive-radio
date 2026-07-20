document.addEventListener("DOMContentLoaded", () => {
  // === DOM Element References ===
  const tuneInOverlay = document.getElementById("tunein-overlay");
  const tuneInBtn = document.getElementById("tunein-btn");
  
  const vinylOuter = document.getElementById("vinyl-outer");
  const vinylInner = document.getElementById("vinyl-inner");
  const trackTitle = document.getElementById("track-title");
  const trackArtist = document.getElementById("track-artist");
  
  const mainPlayBtn = document.getElementById("main-play-btn");
  const playIcon = document.getElementById("play-icon");
  const pauseIcon = document.getElementById("pause-icon");
  
  const modeLiveBtn = document.getElementById("mode-live");
  const modeInteractiveBtn = document.getElementById("mode-interactive");
  const liveBadge = document.getElementById("live-badge");
  const modeBadge = document.getElementById("mode-badge");
  
  const volumeSlider = document.getElementById("volume-slider");
  const volumeIcon = document.getElementById("volume-icon");
  
  const playlistItemsContainer = document.getElementById("playlist-items");
  const canvas = document.getElementById("visualizer-canvas");
  const canvasCtx = canvas.getContext("2d");

  // === Global State & Helpers ===
  let playlist = [];
  let totalPlaylistDuration = 0;

  function getDriveStreamUrl(fileId) {
    return `https://docs.google.com/uc?export=download&id=${fileId}`;
  }

  function getTrackUrl(track) {
    if (track.type === "drive") {
      return getDriveStreamUrl(track.id);
    }
    return track.url;
  }
  
  let isPlaying = false;
  let isLiveMode = true; // เริ่มต้นที่โหมด Live วิทยุ 24 ชม.
  let currentTrackIndex = 0;
  let audioContext = null;
  let analyser = null;
  let dataArray = null;
  let sourceNode = null;
  let isAudioContextInitialized = false;
  let syncIntervalId = null;
  let pendingSeekTime = null;

  // สร้างออบเจกต์ Audio
  const audio = new Audio();
  // ลบการบังคับ CORS เพื่อให้เล่นเสียงได้ทุกแหล่งลิงก์ (แต่อาจส่งผลให้ Visualizer เป็นเส้นตรงหากแหล่งนั้นไม่รองรับ CORS)

  // === ฟังก์ชันการคำนวณและซิงค์เวลาวิทยุ 24 ชม. ===

  /**
   * คำนวณว่า ณ วินาทีนี้ เพลงไหนควรเล่น และเล่นอยู่ที่วินาทีที่เท่าไหร่
   */
  function calculateLiveTrack() {
    if (totalPlaylistDuration === 0) return { index: 0, offset: 0 };

    const currentTimeSec = Math.floor(Date.now() / 1000);
    // ใช้เครื่องหมาย Modulo เพื่อทำเพลงวนซ้ำตามช่วงเวลา
    const offsetInPlaylist = currentTimeSec % totalPlaylistDuration;

    let accumulatedTime = 0;
    for (let i = 0; i < playlist.length; i++) {
      const duration = playlist[i].duration;
      if (offsetInPlaylist >= accumulatedTime && offsetInPlaylist < accumulatedTime + duration) {
        return {
          index: i,
          offset: offsetInPlaylist - accumulatedTime
        };
      }
      accumulatedTime += duration;
    }

    return { index: 0, offset: 0 };
  }

  /**
   * ซิงโครไนซ์ตำแหน่งการเล่นเพลงกับเวลาวิทยุสด 24 ชม.
   * @param {boolean} forceReload - บังคับให้โหลดไฟล์เสียงใหม่หรือไม่
   */
  function syncLivePlayer(forceReload = false) {
    if (!isLiveMode) return;

    const { index, offset } = calculateLiveTrack();

    // ตรวจสอบว่าต้องสลับเพลงหรือโหลดใหม่หรือไม่
    if (currentTrackIndex !== index || forceReload || audio.src === "") {
      currentTrackIndex = index;
      const track = playlist[currentTrackIndex];
      
      // อัปเดตข้อมูลเพลงบน UI
      updateTrackUI(track);
      
      // โหลดเพลงและสตรีม
      audio.src = getTrackUrl(track);
      audio.load();
    }

    // ซิงค์ตำแหน่งเวลาเล่นปัจจุบัน (Current Time)
    // ต้องตรวจสอบก่อนว่าเบราว์เซอร์โหลดข้อมูลหัวเพลง (metadata) เสร็จแล้วหรือไม่ (readyState >= 1) เพื่อป้องกันเบราว์เซอร์ขัดข้อง
    if (audio.readyState >= 1) {
      if (Math.abs(audio.currentTime - offset) > 2) {
        // จำกัดการข้ามไม่ให้เกินระยะเวลาจริงของเพลง
        audio.currentTime = Math.min(offset, audio.duration || offset);
        pendingSeekTime = null;
      }
    } else {
      // หากยังโหลดไม่เสร็จ ให้เก็บค่าไว้รอข้ามหลังจากรับอีเวนต์ loadedmetadata
      pendingSeekTime = offset;
    }
  }

  // === การจัดการระบบเสียง Audio & Visualizer ===

  /**
   * เริ่มการทำงานของ AudioContext เมื่อผู้ใช้ Interact กับหน้าจอครั้งแรก
   */
  function initAudioContext() {
    if (isAudioContextInitialized) return;

    try {
      audioContext = new (window.AudioContext || window.webkitAudioContext)();
      analyser = audioContext.createAnalyser();
      analyser.fftSize = 256; // ขนาดแถบความถี่ (128 แถบ)
      const bufferLength = analyser.frequencyBinCount;
      dataArray = new Uint8Array(bufferLength);

      // เชื่อมต่อ HTMLAudioElement เข้ากับ Web Audio API Analyser
      sourceNode = audioContext.createMediaElementSource(audio);
      sourceNode.connect(analyser);
      analyser.connect(audioContext.destination);

      isAudioContextInitialized = true;
      drawVisualizer();
    } catch (e) {
      console.warn("ไม่สามารถรัน Web Audio API ได้เนื่องจากนโยบาย CORS หรือเบราว์เซอร์ไม่รองรับ กำลังสลับไปยังโหมดอนิเมชันปกติ:", e);
      // เริ่มต้นโหมด Mock Visualizer
      drawMockVisualizer();
    }
  }

  /**
   * วาดแผงความถี่เสียงด้วย Canvas
   */
  function drawVisualizer() {
    if (!isAudioContextInitialized || !analyser) return;

    requestAnimationFrame(drawVisualizer);

    const width = canvas.width = canvas.clientWidth;
    const height = canvas.height = canvas.clientHeight;

    analyser.getByteFrequencyData(dataArray);

    // คำนวณสัญญาณรวมทั้งหมดเพื่อเช็คว่าติดปัญหา CORS หรือไม่ (สัญญาณเงียบสนิททั้งหมด)
    let totalSignal = 0;
    for (let i = 0; i < dataArray.length; i++) {
      totalSignal += dataArray[i];
    }

    canvasCtx.clearRect(0, 0, width, height);

    // สร้างพื้นหลังไล่สีเข้มใน Visualizer
    canvasCtx.fillStyle = "rgba(8, 9, 17, 0.2)";
    canvasCtx.fillRect(0, 0, width, height);

    // หากกำลังเล่นเพลงอยู่ แต่สัญญาณความถี่เป็น 0 ทั้งหมด (น่าจะเกิดจากสิทธิ์ CORS ในการตรวจจับความถี่) ให้สลับไปใช้คลื่นไซน์จำลอง
    if (isPlaying && totalSignal === 0) {
      drawMockWaves(width, height);
      return;
    }

    const barWidth = (width / dataArray.length) * 1.5;
    let barHeight;
    let x = 0;

    for (let i = 0; i < dataArray.length; i++) {
      barHeight = (dataArray[i] / 255) * height * 0.85;

      // ป้องกันแถบสั้นเกินไปขณะเล่น
      if (isPlaying && barHeight < 5) {
        barHeight = 5 + Math.random() * 5;
      }

      // ไล่เฉดสีคลื่นเสียงเป็น Neon Cyan -> Neon Purple
      const gradient = canvasCtx.createLinearGradient(0, height, 0, height - barHeight);
      gradient.addColorStop(0, "rgba(189, 0, 255, 0.2)");
      gradient.addColorStop(0.5, "rgba(0, 240, 255, 0.8)");
      gradient.addColorStop(1, "#00f0ff");

      canvasCtx.fillStyle = gradient;
      
      // วาดแถบแท่งเสียงแบบมนเหลี่ยม
      canvasCtx.beginPath();
      canvasCtx.roundRect(x, height - barHeight, barWidth - 2, barHeight, 4);
      canvasCtx.fill();

      x += barWidth;
    }
  }

  /**
   * วาดคลื่นเสียงจำลองหากเกิดปัญหาสิทธิ์ CORS บนไฟล์เสียงของ Drive
   */
  let mockPhase = 0;
  
  function drawMockWaves(width, height) {
    if (!isPlaying) {
      // วาดเส้นตรงเรียบๆ เมื่อเพลงหยุด
      canvasCtx.strokeStyle = "rgba(0, 240, 255, 0.3)";
      canvasCtx.lineWidth = 3;
      canvasCtx.beginPath();
      canvasCtx.moveTo(0, height / 2);
      canvasCtx.lineTo(width, height / 2);
      canvasCtx.stroke();
      return;
    }

    mockPhase += 0.1;
    canvasCtx.lineWidth = 3;

    // วาดคลื่นไซน์ซ้อนกัน 3 เส้นด้วยสีต่างกัน
    const waves = [
      { amplitude: 25, frequency: 0.015, color: "rgba(0, 240, 255, 0.8)", speed: 0.05 },
      { amplitude: 15, frequency: 0.03, color: "rgba(189, 0, 255, 0.6)", speed: -0.03 },
      { amplitude: 10, frequency: 0.008, color: "rgba(255, 255, 255, 0.3)", speed: 0.02 }
    ];

    waves.forEach(wave => {
      canvasCtx.strokeStyle = wave.color;
      canvasCtx.beginPath();

      for (let x = 0; x < width; x++) {
        const y = height / 2 + Math.sin(x * wave.frequency + mockPhase * wave.speed) * wave.amplitude;
        if (x === 0) {
          canvasCtx.moveTo(x, y);
        } else {
          canvasCtx.lineTo(x, y);
        }
      }
      canvasCtx.stroke();
    });
  }

  function drawMockVisualizer() {
    requestAnimationFrame(drawMockVisualizer);

    const width = canvas.width = canvas.clientWidth;
    const height = canvas.height = canvas.clientHeight;

    canvasCtx.clearRect(0, 0, width, height);
    canvasCtx.fillStyle = "rgba(8, 9, 17, 0.2)";
    canvasCtx.fillRect(0, 0, width, height);

    drawMockWaves(width, height);
  }

  // === ฟังก์ชันการเล่น/หยุด และการสลับโหมด ===

  function playAudio() {
    // ปลดบล็อกเสียงของเบราว์เซอร์
    if (audioContext && audioContext.state === "suspended") {
      audioContext.resume();
    }
    
    audio.play()
      .then(() => {
        isPlaying = true;
        updatePlaybackUI(true);
      })
      .catch(err => {
        console.error("ไม่สามารถเริ่มเล่นไฟล์เสียงได้อัตโนมัติ:", err);
        isPlaying = false;
        updatePlaybackUI(false);
      });
  }

  function pauseAudio() {
    audio.pause();
    isPlaying = false;
    updatePlaybackUI(false);
  }

  function togglePlay() {
    if (isPlaying) {
      pauseAudio();
    } else {
      if (isLiveMode) {
        // หากเล่นในโหมดไลฟ์ แล้วมีการกดเปิดเสียงใหม่ ให้ซิงค์เวลาปัจจุบันก่อนเล่น
        syncLivePlayer(false);
      }
      playAudio();
    }
  }

  /**
   * สลับโหมดการเล่นระหว่าง Live 24 ชม. และโหมดเลือกเพลงเอง
   * @param {string} mode - 'live' หรือ 'interactive'
   */
  function switchMode(mode) {
    if (mode === "live") {
      isLiveMode = true;
      modeLiveBtn.classList.add("active");
      modeInteractiveBtn.classList.remove("active");
      
      liveBadge.style.display = "flex";
      modeBadge.textContent = "24h Live Stream";
      modeBadge.className = "badge badge-mode";
      
      // แสดงแอนิเมชันปุ่มหลัก
      mainPlayBtn.style.background = "linear-gradient(135deg, var(--accent-neon-blue), var(--accent-neon-purple))";

      // ซิงค์ระบบวิทยุสดทันที
      syncLivePlayer(true);
      
      // ตั้งเวลาเช็คการซิงค์ทุกๆ 10 วินาทีเพื่อความแม่นยำ
      if (!syncIntervalId) {
        syncIntervalId = setInterval(() => {
          if (isLiveMode && isPlaying) {
            syncLivePlayer(false);
          }
        }, 10000);
      }
    } else {
      isLiveMode = false;
      modeLiveBtn.classList.remove("active");
      modeInteractiveBtn.classList.add("active");
      
      liveBadge.style.display = "none";
      modeBadge.textContent = "Interactive Mode";
      modeBadge.className = "badge badge-mode";
      
      // เปลี่ยนสีปุ่มหลักเป็นโทนสีม่วง/ชมพูสำหรับโหมดแมนนวล
      mainPlayBtn.style.background = "linear-gradient(135deg, var(--accent-neon-purple), #ff007a)";

      // หยุดการวนลูปเช็คเวลาวิทยุ
      if (syncIntervalId) {
        clearInterval(syncIntervalId);
        syncIntervalId = null;
      }
    }
    
    // รีเรนเดอร์ Playlist Sidebar เพื่ออัปเดตสิทธิ์การกดเล่น
    renderPlaylist();
  }

  // === ฟังก์ชันการเรนเดอร์ UI ===

  /**
   * อัปเดตข้อมูลเพลงที่แสดงบนหน้าปัดวิทยุ
   */
  function updateTrackUI(track) {
    trackTitle.textContent = track.title;
    trackArtist.textContent = track.artist;
    vinylInner.style.backgroundImage = `url('${track.cover}')`;
    
    // อัปเดตรายการเพลงใน Playlist ไฮไลต์แถวเพลงที่เล่นอยู่
    const items = playlistItemsContainer.querySelectorAll(".playlist-item");
    items.forEach((item, index) => {
      if (index === currentTrackIndex) {
        item.classList.add("active");
      } else {
        item.classList.remove("active");
      }
    });
  }

  /**
   * อัปเดตสัญลักษณ์การเล่น/หยุดของ UI
   */
  function updatePlaybackUI(isCurrentlyPlaying) {
    if (isCurrentlyPlaying) {
      playIcon.style.display = "none";
      pauseIcon.style.display = "block";
      vinylOuter.classList.add("vinyl-spin");
      vinylOuter.classList.remove("vinyl-spin-paused");
      vinylOuter.classList.add("vinyl-playing");
    } else {
      playIcon.style.display = "block";
      pauseIcon.style.display = "none";
      vinylOuter.classList.remove("vinyl-playing");
      // หยุดหมุนแผ่นเสียงชั่วคราว ณ ตำแหน่งปัจจุบัน
      vinylOuter.classList.add("vinyl-spin-paused");
    }
  }

  /**
   * จัดรูปแบบระยะเวลาของเพลง จากวินาที -> นาที:วินาที (เช่น 180 -> 3:00)
   */
  function formatDuration(sec) {
    const minutes = Math.floor(sec / 60);
    const seconds = Math.floor(sec % 60);
    return `${minutes}:${seconds < 10 ? "0" : ""}${seconds}`;
  }

  /**
   * สร้างรายการเพลงในช่อง Sidebar ขวา
   */
  function renderPlaylist() {
    playlistItemsContainer.innerHTML = "";

    playlist.forEach((track, index) => {
      const item = document.createElement("div");
      item.className = `playlist-item ${index === currentTrackIndex ? "active" : ""}`;
      
      // ป้ายบอกแหล่งที่มา (GDrive หรือ Direct Link)
      const badgeText = track.type === "drive" ? "G-Drive" : "Stream";
      const badgeClass = track.type === "drive" ? "border: 1px solid rgba(16, 185, 129, 0.4); color: #10b981; background: rgba(16, 185, 129, 0.08);" : "border: 1px solid rgba(99, 102, 241, 0.4); color: #6366f1; background: rgba(99, 102, 241, 0.08);";

      item.innerHTML = `
        <div class="item-index">${index + 1}</div>
        <div class="item-cover" style="background-image: url('${track.cover}')"></div>
        <div class="item-details">
          <div class="item-title">${track.title}</div>
          <div class="item-artist" style="display: flex; align-items: center; gap: 8px;">
            <span>${track.artist}</span>
            <span style="font-size: 0.65rem; padding: 1px 5px; border-radius: 4px; ${badgeClass}">${badgeText}</span>
          </div>
        </div>
        <div class="item-duration">${formatDuration(track.duration)}</div>
      `;

      // การกดเลือกเล่นเพลงบนแถบด้านข้าง
      item.addEventListener("click", () => {
        if (isLiveMode) {
          // หากอยู่ในโหมดไลฟ์ ให้ส่งสัญญาณบอกเตือน
          alert("📻 ตอนนี้คุณกำลังฟังในโหมดวิทยุสด 24 ชม. (ไม่สามารถคลิกเลือกเพลงได้)\n\nโปรดเปลี่ยนเป็น 'โหมดฟังส่วนตัว' (Interactive Mode) ด้านล่างก่อน เพื่อเลือกเล่นเพลงเดี่ยวได้ตามใจชอบครับ!");
          return;
        }

        // เล่นเพลงที่กดเลือก
        currentTrackIndex = index;
        const selectedTrack = playlist[currentTrackIndex];
        
        updateTrackUI(selectedTrack);
        audio.src = getTrackUrl(selectedTrack);
        audio.load();
        
        isPlaying = true;
        playAudio();
      });

      playlistItemsContainer.appendChild(item);
    });
  }

  // === การตั้งค่า Event Listeners และการควบคุมอื่น ๆ ===

  // ปุ่มกดเล่น/หยุดหลัก
  mainPlayBtn.addEventListener("click", togglePlay);

  // ปุ่มสลับโหมด
  modeLiveBtn.addEventListener("click", () => switchMode("live"));
  modeInteractiveBtn.addEventListener("click", () => switchMode("interactive"));

  // แถบปรับเสียง (Volume Slider)
  volumeSlider.addEventListener("input", (e) => {
    const val = parseFloat(e.target.value);
    audio.volume = val;
    
    // อัปเดตไอคอนระดับเสียง
    if (val === 0) {
      volumeIcon.innerHTML = `
        <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><line x1="23" y1="9" x2="17" y2="15"></line><line x1="17" y1="9" x2="23" y2="15"></line></svg>
      `;
    } else if (val < 0.5) {
      volumeIcon.innerHTML = `
        <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path></svg>
      `;
    } else {
      volumeIcon.innerHTML = `
        <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07"></path></svg>
      `;
    }
  });

  // คลิกที่ไอคอนระดับเสียงเพื่อ Mute/Unmute
  let lastVolume = 0.8;
  volumeIcon.addEventListener("click", () => {
    if (audio.volume > 0) {
      lastVolume = audio.volume;
      audio.volume = 0;
      volumeSlider.value = 0;
      volumeSlider.dispatchEvent(new Event("input"));
    } else {
      audio.volume = lastVolume;
      volumeSlider.value = lastVolume;
      volumeSlider.dispatchEvent(new Event("input"));
    }
  });

  // เมื่อเพลงเล่นจบในโหมด Interactive ให้เล่นเพลงถัดไปอัตโนมัติ
  audio.addEventListener("ended", () => {
    if (isLiveMode) {
      // โหมดวิทยุสด: คำนวณเพลงใหม่ตามเวลาปัจจุบันและเล่นต่อทันที
      syncLivePlayer(true);
    } else {
      // โหมดธรรมดา: เล่นเพลงถัดไป
      currentTrackIndex = (currentTrackIndex + 1) % playlist.length;
      const track = playlist[currentTrackIndex];
      updateTrackUI(track);
      audio.src = getTrackUrl(track);
      audio.load();
      playAudio();
    }
  });

  // ปุ่มกด Tune In ต้อนรับ (Mobile Autoplay Workaround)
  tuneInBtn.addEventListener("click", () => {
    // ซ่อนแผ่น Overlay บังหน้า
    tuneInOverlay.classList.add("hidden");
    
    // ตั้งค่า Audio
    initAudioContext();
    
    // เริ่มทำงานวิทยุสด 24 ชม.
    switchMode("live");
    
    // ตั้งค่าระดับเสียงเริ่มต้น
    audio.volume = parseFloat(volumeSlider.value);
    
    // กดเล่นวิทยุทันที
    isPlaying = true;
    playAudio();
  });

  // เมื่อเบราว์เซอร์โหลดข้อมูลหัวไฟล์เสียงเสร็จแล้ว ให้ข้ามตำแหน่งไปจุดที่กำลังเล่นวิทยุสดอยู่
  audio.addEventListener("loadedmetadata", () => {
    if (pendingSeekTime !== null) {
      // ตรวจสอบว่าไม่ให้สไลด์วินาทีเกินระยะเวลาจริงของเพลง
      const seekTo = Math.min(pendingSeekTime, audio.duration || pendingSeekTime);
      audio.currentTime = seekTo;
      pendingSeekTime = null;
    }
  });

  // จัดการปรับค่าหากเบราว์เซอร์มีปัญหาโหลดเสียง
  audio.addEventListener("error", (e) => {
    console.error("เกิดข้อผิดพลาดในการโหลดไฟล์เสียง:", e);
    // หากไฟล์โหลดไม่ได้ ให้เล้ามไปเพลงถัดไปอัตโนมัติในโหมด Live
    if (isLiveMode) {
      setTimeout(() => {
        syncLivePlayer(true);
      }, 3000);
    }
  });

  // === ระบบโหลดข้อมูลเพลงข้ามระบบ (API หรือ Local fallback) ===
  function loadPlaylistData() {
    fetch("/api/playlist")
      .then(res => {
        if (!res.ok) throw new Error("API ดึงข้อมูลเพลงไม่ได้");
        return res.json();
      })
      .then(data => {
        playlist = data;
        onPlaylistLoaded();
      })
      .catch(err => {
        console.warn("เซิร์ฟเวอร์หลังบ้านยังไม่ได้เปิด หรือไม่พบ API โหลดเพลง กำลังดึงผ่าน LocalStorage / ค่าเริ่มต้น:", err);
        const localData = localStorage.getItem("aether_playlist");
        if (localData) {
          playlist = JSON.parse(localData);
        } else {
          // ใช้เพลย์ลิสต์ตั้งต้นหากไม่มีข้อมูลคลังเพลง
          playlist = [
            {
              "title": "Aetherial Echoes (Demo 1)",
              "artist": "SoundHelix",
              "type": "direct",
              "url": "https://www.soundhelix.com/examples/mp3/SoundHelix-Song-1.mp3",
              "duration": 372,
              "cover": "https://images.unsplash.com/photo-1614613535308-eb5fbd3d2c17?w=500&q=80"
            },
            {
              "title": "Synthwave Journey (Demo 2)",
              "artist": "SoundHelix",
              "type": "direct",
              "url": "https://www.soundhelix.com/examples/mp3/SoundHelix-Song-2.mp3",
              "duration": 425,
              "cover": "https://images.unsplash.com/photo-1508700115892-45ecd05ae2ad?w=500&q=80"
            },
            {
              "title": "Neon Dreams (Demo 3)",
              "artist": "SoundHelix",
              "type": "direct",
              "url": "https://www.soundhelix.com/examples/mp3/SoundHelix-Song-3.mp3",
              "duration": 344,
              "cover": "https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?w=500&q=80"
            }
          ];
        }
        onPlaylistLoaded();
      });
  }

  function onPlaylistLoaded() {
    totalPlaylistDuration = playlist.reduce((sum, track) => sum + track.duration, 0);
    const countElement = document.getElementById("playlist-count");
    if (countElement) {
      countElement.textContent = `(${playlist.length})`;
    }
    renderPlaylist();
    
    // ตั้งค่าระดับเสียงเริ่มต้น
    audio.volume = parseFloat(volumeSlider.value);
    
    // โหลดเพลงและซิงค์เครื่องเล่นวิทยุสดครั้งแรก
    if (isLiveMode) {
      syncLivePlayer(true);
    }

    // พยายามสั่งเล่นเสียงอัตโนมัติทันที
    attemptAutoplay();
  }

  function attemptAutoplay() {
    // พยายามเรียกฟังก์ชัน play ของ HTML5 Audio
    audio.play()
      .then(() => {
        // เบราว์เซอร์อนุญาตให้เล่นเสียงอัตโนมัติ (เช่น เคยเข้ามาใช้งานบ่อย หรือปิดโหมดเงียบไว้)
        console.log("Autoplay สำเร็จ! เริ่มต้นเล่นวิทยุอัตโนมัติ");
        isPlaying = true;
        initAudioContext();
        tuneInOverlay.classList.add("hidden");
        updatePlaybackUI(true);
      })
      .catch(err => {
        // เบราว์เซอร์บล็อกการส่งเสียง (ตามนโยบายความปลอดภัยทั่วไปของ Chrome/Safari/มือถือ)
        console.log("Autoplay ถูกบล็อกโดยเบราว์เซอร์ รอผู้ใช้กดคลิก Tune In:", err);
        // หน้าเว็บจะยังคงแสดง Overlay 'Tune In' เพื่อรอให้ผู้ใช้คลิกเปิดระบบเสียงเอง
      });
  }

  // เรียกใช้ฟังก์ชันดึงข้อมูลเพลย์ลิสต์
  loadPlaylistData();
});
