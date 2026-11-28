(() => {
  "use strict";

  const API_URL = "/api/garden";
  const SCENE_PAGE_SIZE = 30;
  const SVG_NS = "http://www.w3.org/2000/svg";
  const PLANTS = {
    seed: { label: "Seed" },
    flower: { label: "Flower" },
    sapling: { label: "Sapling" },
    tree: { label: "Tree" },
    clover: { label: "Clover" }
  };
  const forestView = document.getElementById("forestView");
  const galleryView = document.getElementById("galleryView");
  const forestPlants = document.getElementById("forestPlants");
  const forestScene = document.getElementById("forestScene");
  const forestEmpty = document.getElementById("forestEmpty");
  const forestLoading = document.getElementById("forestLoading");
  const plantCount = document.getElementById("plantCount");
  const loadMoreButton = document.getElementById("loadMoreButton");
  const previousPathButton = document.getElementById("previousPathButton");
  const plantFilter = document.getElementById("plantFilter");
  const plantDetail = document.getElementById("plantDetail");
  const composerDialog = document.getElementById("composerDialog");
  const plantDialog = document.getElementById("plantDialog");
  const readerDialog = document.getElementById("readerDialog");
  const letterForm = document.getElementById("letterForm");
  const plantForm = document.getElementById("plantForm");
  const letterStatus = document.getElementById("letterStatus");
  const submitLetterButton = document.getElementById("submitLetter");
  const submitPlantButton = document.getElementById("submitPlant");
  const gallerySort = document.getElementById("gallerySort");
  const letterGallery = document.getElementById("letterGallery");
  const galleryEmpty = document.getElementById("galleryEmpty");
  const galleryMoreButton = document.getElementById("galleryMoreButton");
  const keeperPanel = document.getElementById("keeperPanel");
  const keeperSecret = document.getElementById("keeperSecret");
  const reviewQueue = document.getElementById("reviewQueue");
  const toast = document.getElementById("gardenToast");

  const state = {
    plants: [],
    nextPlantPage: 0,
    currentScenePage: 0,
    selectedPlantId: null,
    plantTotal: null,
    loadingPlants: false,
    plantsUnavailable: false,
    galleryPage: 0,
    gallerySort: "newest",
    galleryMore: true,
    loadingGallery: false,
    galleryLoaded: false,
    keeperKey: "",
    currentLetter: null,
    toastTimer: 0
  };

  function showToast(message) {
    toast.textContent = message;
    toast.classList.add("show");
    window.clearTimeout(state.toastTimer);
    state.toastTimer = window.setTimeout(() => toast.classList.remove("show"), 4200);
  }

  async function request(url, options = {}) {
    const response = await fetch(url, {
      cache: "no-store",
      credentials: "same-origin",
      ...options
    });
    const contentType = response.headers.get("content-type") || "";
    const payload = contentType.includes("application/json") ? await response.json() : null;
    if (!response.ok) {
      const error = new Error(payload && typeof payload.error === "string" ? payload.error : `The garden returned ${response.status}.`);
      error.status = response.status;
      throw error;
    }
    if (!payload || typeof payload !== "object") throw new Error("The garden returned an unexpected response.");
    return payload;
  }

  function dateLabel(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "A little while ago";
    return new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" }).format(date);
  }

  function svgShape(name, attributes) {
    const shape = document.createElementNS(SVG_NS, name);
    for (const [key, value] of Object.entries(attributes)) shape.setAttribute(key, value);
    return shape;
  }

  function plantIllustration(plant) {
    const type = PLANTS[plant.plantType] ? plant.plantType : "seed";
    const grown = plant.stage === "grown";
    const svg = svgShape("svg", {
      class: `plant-art plant-art-${type}${grown ? " grown" : ""}`,
      viewBox: "0 0 80 88",
      "aria-hidden": "true",
      focusable: "false"
    });
    const add = (name, attributes) => svg.append(svgShape(name, attributes));

    if (type === "flower") {
      add("path", { class: "plant-stem", d: "M40 77 C38 62 43 50 40 36" });
      add("path", { class: "plant-leaf", d: "M40 61 C27 48 20 57 37 66 Z" });
      add("path", { class: "plant-leaf", d: "M41 54 C53 41 61 48 44 60 Z" });
      for (let petal = 0; petal < 6; petal += 1) {
        add("ellipse", {
          class: "flower-petal",
          cx: "40",
          cy: "26",
          rx: "7",
          ry: "12",
          transform: `rotate(${petal * 60} 40 36)`
        });
      }
      add("circle", { class: "flower-center", cx: "40", cy: "36", r: "6" });
    } else if (type === "clover") {
      add("path", { class: "plant-stem", d: "M40 78 C39 62 42 51 40 39" });
      for (const [x, y, rotation] of [[31, 35, -35], [48, 34, 35], [31, 49, 35], [49, 49, -35]]) {
        add("path", {
          class: "clover-leaf",
          d: `M40 43 C${x - 12} ${y - 11} ${x - 13} ${y + 6} ${x} ${y + 9} C${x + 12} ${y + 7} ${x + 12} ${y - 9} ${x} ${y - 4} Z`,
          transform: `rotate(${rotation} 40 43)`
        });
      }
    } else if (type === "seed" && !grown) {
      add("path", { class: "plant-soil", d: "M19 72 Q40 64 61 72 Q40 82 19 72 Z" });
      add("ellipse", { class: "seed-body", cx: "40", cy: "68", rx: "8", ry: "4", transform: "rotate(-20 40 68)" });
      add("path", { class: "seed-sprout", d: "M40 67 C38 57 44 53 48 49" });
      add("ellipse", { class: "plant-leaf", cx: "48", cy: "48", rx: "8", ry: "4", transform: "rotate(-25 48 48)" });
    } else {
      const young = (type === "seed" && !grown) || (type === "sapling" && !grown);
      add("path", { class: "plant-trunk", d: young ? "M40 76 C40 65 40 54 41 42" : "M35 79 C38 65 37 54 36 42 L44 42 C43 57 44 67 49 79 Z" });
      add("path", { class: "plant-branch", d: "M40 55 C31 48 28 43 27 37 M41 52 C49 46 53 41 54 34" });
      const canopy = young
        ? [[40, 35, 14], [30, 43, 10], [49, 43, 10]]
        : [[40, 22, 16], [27, 33, 14], [53, 33, 14], [32, 46, 13], [49, 46, 13], [40, 39, 15]];
      for (const [cx, cy, radius] of canopy) {
        add("circle", { class: "tree-leaf", cx: String(cx), cy: String(cy), r: String(radius) });
      }
      add("path", { class: "plant-highlight", d: "M31 28 Q37 18 44 19" });
    }
    return svg;
  }

  function plantPosition(index) {
    const columns = 5;
    const row = Math.floor(index / columns);
    const column = index % columns;
    const lane = (column * 2 + row * 3) % columns;
    const jitterX = ((index * 37 + 13) % 11) - 5;
    const jitterY = ((index * 29 + 7) % 53) - 26;
    const left = 16 + lane * 15.8 + jitterX + (row % 2 ? 2 : 0);
    const top = 238 + row * 112 + jitterY;
    return { left: `${left}%`, top: `${top}px` };
  }

  function renderPlants() {
    const selectedType = plantFilter.value;
    forestPlants.replaceChildren();
    const start = state.currentScenePage * SCENE_PAGE_SIZE;
    const scenePlants = state.plants.slice(start, start + SCENE_PAGE_SIZE);
    const shown = scenePlants.filter((plant) => selectedType === "all" || plant.plantType === selectedType);
    forestScene.style.minHeight = `${Math.max(600, 350 + Math.ceil(scenePlants.length / 5) * 112)}px`;
    forestEmpty.hidden = shown.length !== 0 || state.loadingPlants;
    forestEmpty.textContent = state.plantsUnavailable
      ? "The garden is taking a quiet moment. Please try again."
      : state.plants.length && selectedType !== "all"
        ? `There are no ${PLANTS[selectedType]?.label.toLowerCase() || "matching plants"} along this path yet.`
        : "This path is still waiting for its first planting. Little things take time.";
    plantCount.textContent = state.plantTotal === null
      ? `${state.plants.length} little ${state.plants.length === 1 ? "beginning" : "beginnings"}`
      : `${state.plantTotal.toLocaleString()} little ${state.plantTotal === 1 ? "beginning" : "beginnings"}`;
    for (const [index, plant] of scenePlants.entries()) {
      if (selectedType !== "all" && plant.plantType !== selectedType) continue;
      const button = document.createElement("button");
      button.className = `plant-in-scene plant-type-${plant.plantType || "seed"}`;
      button.type = "button";
      button.dataset.plantId = plant.id;
      const position = plantPosition(index);
      button.style.left = position.left;
      button.style.top = position.top;
      button.setAttribute("aria-label", `${PLANTS[plant.plantType]?.label || "Plant"}, ${plant.stage}, planted ${dateLabel(plant.plantedAt)}. View details.`);
      const illustration = plantIllustration(plant);
      const illustrationWrap = document.createElement("span");
      illustrationWrap.className = "plant-illustration";
      illustrationWrap.append(illustration);
      const stage = document.createElement("span");
      stage.className = "plant-stage";
      stage.textContent = plant.thoughtText ? "a thought took root" : "growing quietly";
      button.append(illustrationWrap, stage);
      if (plant.thoughtText) {
        const marker = document.createElement("span");
        marker.className = "plant-marker";
        marker.setAttribute("aria-hidden", "true");
        button.append(marker);
      }
      if (plant.id === state.selectedPlantId) button.classList.add("highlighted");
      button.addEventListener("click", () => {
        state.selectedPlantId = plant.id;
        forestPlants.querySelectorAll(".plant-in-scene.highlighted").forEach((item) => item.classList.remove("highlighted"));
        button.classList.add("highlighted");
        forestScene.classList.remove("forest-touched");
        void forestScene.offsetWidth;
        forestScene.classList.add("forest-touched");
        window.setTimeout(() => forestScene.classList.remove("forest-touched"), 1700);
        showPlantDetails(plant);
      });
      forestPlants.append(button);
    }
    previousPathButton.hidden = state.currentScenePage === 0;
    previousPathButton.disabled = state.loadingPlants;
    const hasLoadedNext = start + SCENE_PAGE_SIZE < state.plants.length;
    loadMoreButton.hidden = !hasLoadedNext && (state.nextPlantPage === null || state.nextPlantPage === undefined);
    loadMoreButton.disabled = state.loadingPlants;
  }

  function showPlantDetails(plant) {
    const type = PLANTS[plant.plantType] || PLANTS.seed;
    const detailIllustration = document.getElementById("detailIllustration");
    detailIllustration.replaceChildren(plantIllustration(plant));
    document.getElementById("detailTitle").textContent = `${type.label} · ${plant.stage === "grown" ? "grown with time" : "still growing"}`;
    document.getElementById("detailText").textContent = `Planted ${dateLabel(plant.plantedAt)}. ${plant.source === "inspired" ? "Planted in response to a shared letter." : plant.source === "garden" ? "Planted quietly, without a letter." : "A little beginning someone chose to leave here."}`;
    document.getElementById("detailLetter").textContent = plant.source === "garden"
      ? "This plant was planted on its own, without a letter."
      : plant.thoughtText
      ? `A public letter is rooted here: “${plant.thoughtText.slice(0, 115)}${plant.thoughtText.length > 115 ? "…" : ""}”`
      : "Its letter, if there was one, was left private.";
    const readButton = document.getElementById("readPlantLetter");
    readButton.hidden = !plant.thoughtLetterId || !plant.thoughtText;
    readButton.onclick = () => openLetter({
      id: plant.thoughtLetterId,
      text: plant.thoughtText,
      createdAt: plant.thoughtCreatedAt || plant.plantedAt,
      plantId: plant.source === "letter" ? plant.id : null,
      plantType: plant.plantType
    });
    plantDetail.hidden = false;
  }

  async function loadPlants() {
    if (state.loadingPlants || state.nextPlantPage === null) return;
    state.loadingPlants = true;
    forestLoading.hidden = false;
    renderPlants();
    try {
      const page = state.nextPlantPage;
      const payload = await request(`${API_URL}?mode=plants&page=${page}`);
      if (!Array.isArray(payload.plants)) throw new Error("The garden did not send its plants.");
      state.plantsUnavailable = false;
      const existing = new Set(state.plants.map((plant) => plant.id));
      state.plants.push(...payload.plants.filter((plant) => plant && typeof plant.id === "string" && !existing.has(plant.id)));
      state.currentScenePage = page;
      state.plantTotal = Number.isSafeInteger(payload.total) ? payload.total : state.plantTotal;
      state.nextPlantPage = payload.nextPage === null ? null : Number.isSafeInteger(payload.nextPage) ? payload.nextPage : null;
      renderPlants();
    } catch (error) {
      state.plantsUnavailable = true;
      showToast(error.message || "The garden could not be reached. Please try again.");
    } finally {
      state.loadingPlants = false;
      forestLoading.hidden = true;
      renderPlants();
    }
  }

  function showView(name) {
    const showForest = name === "forest";
    forestView.hidden = !showForest;
    galleryView.hidden = showForest;
    document.getElementById("forestButton").classList.toggle("active", showForest);
    document.getElementById("forestButton").setAttribute("aria-pressed", String(showForest));
    document.getElementById("galleryButton").classList.toggle("active", !showForest);
    document.getElementById("galleryButton").setAttribute("aria-pressed", String(!showForest));
    if (!showForest && !state.galleryLoaded) loadGallery();
  }

  function makeLetterNote(letter, index) {
    const article = document.createElement("article");
    article.className = "letter-note";
    article.style.setProperty("--note-tilt", `${index % 2 ? 0.8 : -0.6}deg`);
    const text = document.createElement("p");
    text.textContent = letter.text;
    const footer = document.createElement("footer");
    const date = document.createElement("span");
    date.textContent = dateLabel(letter.createdAt);
    const plantNote = document.createElement("span");
    plantNote.textContent = letter.plantId && PLANTS[letter.plantType]
      ? `${PLANTS[letter.plantType].label} planted`
      : "Shared thought";
    const open = document.createElement("button");
    open.className = "soft-button";
    open.type = "button";
    open.textContent = "Open letter";
    open.addEventListener("click", () => openLetter(letter));
    footer.append(date, plantNote, open);
    article.append(text, footer);
    return article;
  }

  async function loadGallery() {
    if (state.loadingGallery || !state.galleryMore) return;
    state.loadingGallery = true;
    galleryMoreButton.disabled = true;
    try {
      const payload = await request(`${API_URL}?mode=gallery&page=${state.galleryPage}&sort=${state.gallerySort}`);
      if (!Array.isArray(payload.letters)) throw new Error("The gallery did not send its letters.");
      const start = letterGallery.children.length;
      payload.letters.forEach((letter, index) => {
        if (letter && typeof letter.id === "string" && typeof letter.text === "string") {
          letterGallery.append(makeLetterNote(letter, start + index));
        }
      });
      state.galleryPage = payload.nextPage === null ? state.galleryPage : Number(payload.nextPage);
      state.galleryMore = payload.nextPage !== null && Number.isSafeInteger(Number(payload.nextPage));
      state.galleryLoaded = true;
      galleryEmpty.hidden = letterGallery.children.length > 0;
      galleryMoreButton.hidden = !state.galleryMore;
    } catch (error) {
      showToast(error.message || "The letters could not be reached. Please try again.");
    } finally {
      state.loadingGallery = false;
      galleryMoreButton.disabled = false;
    }
  }

  function openLetter(letter) {
    state.currentLetter = letter;
    document.getElementById("readerLetter").textContent = letter.text;
    document.getElementById("readerDate").textContent = dateLabel(letter.createdAt);
    const plantType = PLANTS[letter.plantType];
    document.getElementById("readerPlant").textContent = plantType
      ? `A ${plantType.label.toLowerCase()} was planted with this letter.`
      : "This letter was shared without planting anything.";
    const message = document.getElementById("readerMessage");
    message.hidden = Boolean(letter.plantId);
    message.textContent = letter.plantId ? "" : "There is no plant attached to this letter yet. You can plant one inspired by it below.";
    document.getElementById("visitPlantButton").hidden = !letter.plantId;
    document.getElementById("inspiredStatus").textContent = "";
    for (const radio of readerDialog.querySelectorAll('input[name="inspiredPlant"]')) radio.checked = false;
    readerDialog.showModal();
  }

  function closeDialogs() {
    for (const dialog of [composerDialog, plantDialog, readerDialog]) {
      if (dialog.open) dialog.close();
    }
  }

  async function submitLetter(event) {
    event.preventDefault();
    if (!letterForm.reportValidity()) return;
    submitLetterButton.disabled = true;
    letterStatus.textContent = "Your words are being carried gently…";
    const formData = new FormData(letterForm);
    try {
      const payload = await request(API_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          action: "letter",
          text: formData.get("letter"),
          plantType: formData.get("plantType") || null,
          isPublic: document.getElementById("letterPublic").checked
        })
      });
      letterForm.reset();
      letterStatus.textContent = payload.message || "Your letter is resting privately until a garden keeper reviews it.";
      showToast("Your letter has been left in the garden, privately, for review.");
      window.setTimeout(() => {
        if (composerDialog.open) composerDialog.close();
        letterStatus.textContent = "";
      }, 1700);
    } catch (error) {
      letterStatus.textContent = error.message || "The letter could not be sent. Please try again.";
    } finally {
      submitLetterButton.disabled = false;
    }
  }

  async function submitGardenPlant(event) {
    event.preventDefault();
    const selection = plantForm.querySelector('input[name="gardenPlant"]:checked');
    if (!selection || !plantForm.reportValidity()) return;
    submitPlantButton.disabled = true;
    document.getElementById("plantStatus").textContent = "Finding a quiet place for it…";
    try {
      const payload = await request(API_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ action: "plant", plantType: selection.value })
      });
      if (!payload.plant || typeof payload.plant.id !== "string") {
        throw new Error("The garden did not confirm the new plant.");
      }
      const plant = {
        ...payload.plant,
        plantedAt: new Date().toISOString(),
        thoughtLetterId: null,
        thoughtText: null,
        thoughtCreatedAt: null,
        stage: "growing"
      };
      state.plants.push(plant);
      state.currentScenePage = Math.floor((state.plants.length - 1) / SCENE_PAGE_SIZE);
      state.selectedPlantId = plant.id;
      state.plantTotal = state.plantTotal === null ? null : state.plantTotal + 1;
      state.plantsUnavailable = false;
      plantFilter.value = "all";
      plantForm.reset();
      plantDialog.close();
      renderPlants();
      showPlantDetails(plant);
      showToast("Your plant has found a place in the shared garden.");
      forestScene.scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (error) {
      document.getElementById("plantStatus").textContent = error.message || "The plant could not take root just now.";
    } finally {
      submitPlantButton.disabled = false;
    }
  }

  async function plantForLetter() {
    if (!state.currentLetter) return;
    const selection = readerDialog.querySelector('input[name="inspiredPlant"]:checked');
    const status = document.getElementById("inspiredStatus");
    if (!selection) {
      status.textContent = "Choose a plant first, whenever you're ready.";
      return;
    }
    const button = document.getElementById("inspiredPlantButton");
    button.disabled = true;
    status.textContent = "Making a small place for it…";
    try {
      const payload = await request(API_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ action: "plant", letterId: state.currentLetter.id, plantType: selection.value })
      });
      status.textContent = "Your plant has become part of the shared garden.";
      showToast("A new plant has taken root in the shared garden.");
      if (payload.plant && typeof payload.plant.id === "string" && !state.plants.some((plant) => plant.id === payload.plant.id)) {
        state.plants.push({
          ...payload.plant,
          plantedAt: new Date().toISOString(),
          thoughtLetterId: state.currentLetter.id,
          thoughtText: state.currentLetter.text,
          thoughtCreatedAt: state.currentLetter.createdAt,
          stage: "growing"
        });
        state.currentScenePage = Math.floor((state.plants.length - 1) / SCENE_PAGE_SIZE);
        state.selectedPlantId = payload.plant.id;
      }
      state.plantTotal = state.plantTotal === null ? null : state.plantTotal + 1;
      renderPlants();
      selection.checked = false;
    } catch (error) {
      status.textContent = error.message || "The plant could not take root just now.";
    } finally {
      button.disabled = false;
    }
  }

  async function visitLetterPlant() {
    const letter = state.currentLetter;
    if (!letter || !letter.plantId) return;
    closeDialogs();
    showView("forest");
    let plant = state.plants.find((item) => item.id === letter.plantId);
    if (!plant) {
      try {
        const payload = await request(`${API_URL}?mode=plant&id=${encodeURIComponent(letter.plantId)}`);
        plant = payload.plant;
        if (plant && !state.plants.some((item) => item.id === plant.id)) {
          state.plants.push(plant);
          state.currentScenePage = Math.floor((state.plants.length - 1) / SCENE_PAGE_SIZE);
        } else if (plant) {
          state.currentScenePage = Math.floor(state.plants.findIndex((item) => item.id === plant.id) / SCENE_PAGE_SIZE);
        }
        renderPlants();
      } catch (error) {
        showToast(error.message || "That plant could not be found.");
        return;
      }
    }
    if (plant) {
      if (plantFilter.value !== "all" && plantFilter.value !== plant.plantType) plantFilter.value = "all";
      const plantIndex = state.plants.findIndex((item) => item.id === plant.id);
      if (plantIndex >= 0) state.currentScenePage = Math.floor(plantIndex / SCENE_PAGE_SIZE);
      state.selectedPlantId = plant.id;
      renderPlants();
      const node = [...forestPlants.querySelectorAll(".plant-in-scene")].find((item) => item.dataset.plantId === plant.id);
      if (node) {
        node.scrollIntoView({ behavior: "smooth", block: "center" });
        node.focus({ preventScroll: true });
        node.classList.add("highlighted");
        window.setTimeout(() => node.classList.remove("highlighted"), 2200);
      }

      showPlantDetails(plant);
    }
  }

  async function exploreFurther() {
    const nextStart = (state.currentScenePage + 1) * SCENE_PAGE_SIZE;
    if (nextStart < state.plants.length) {
      state.currentScenePage += 1;
      state.selectedPlantId = null;
      plantDetail.hidden = true;
      renderPlants();
      forestScene.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    await loadPlants();
    forestScene.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  async function moderateLetter(id, status, button) {
    button.disabled = true;
    try {
      await request(`${API_URL}?mode=review`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json", Authorization: `Bearer ${state.keeperKey}` },
        body: JSON.stringify({ id, status })
      });
      button.closest(".review-item").remove();
      if (!reviewQueue.querySelector(".review-item")) {
        const empty = document.createElement("p");
        empty.textContent = "The waiting path is clear for now.";
        reviewQueue.append(empty);
      }
      showToast(status === "approved" ? "The letter has been approved and planted." : "The letter has been declined and kept out of the public garden.");
      state.galleryLoaded = false;
      state.galleryPage = 0;
      state.galleryMore = true;
      letterGallery.replaceChildren();
      if (!galleryView.hidden) loadGallery();
      if (status === "approved" && !forestView.hidden) {
        state.plants = [];
        state.nextPlantPage = 0;
        state.plantTotal = null;
        loadPlants();
      }
    } catch (error) {
      showToast(error.message || "That letter could not be reviewed.");
      button.disabled = false;
    }
  }

  async function openReviewQueue(event) {
    event.preventDefault();
    const key = keeperSecret.value.trim();
    if (!key) return;
    state.keeperKey = key;
    reviewQueue.replaceChildren();
    const loading = document.createElement("p");
    loading.textContent = "Opening the private review path…";
    reviewQueue.append(loading);
    try {
      const payload = await request(`${API_URL}?mode=review`, {
        headers: { Authorization: `Bearer ${state.keeperKey}`, Accept: "application/json" }
      });
      reviewQueue.replaceChildren();
      if (!Array.isArray(payload.letters) || !payload.letters.length) {
        const empty = document.createElement("p");
        empty.textContent = "The waiting path is clear for now.";
        reviewQueue.append(empty);
        return;
      }
      for (const letter of payload.letters) {
        const item = document.createElement("article");
        item.className = "review-item";
        const text = document.createElement("p");
        text.textContent = letter.text;
        const info = document.createElement("p");
        info.textContent = `${letter.isPublic ? "Requested public sharing" : "Private letter"} · ${letter.plantType ? `with a ${PLANTS[letter.plantType]?.label.toLowerCase() || "plant"}` : "no plant selected"} · ${dateLabel(letter.createdAt)}`;
        const actions = document.createElement("footer");
        const approve = document.createElement("button");
        approve.className = "soft-button";
        approve.type = "button";
        approve.textContent = "Approve";
        approve.addEventListener("click", () => moderateLetter(letter.id, "approved", approve));
        const reject = document.createElement("button");
        reject.className = "quiet-button";
        reject.type = "button";
        reject.textContent = "Decline";
        reject.addEventListener("click", () => moderateLetter(letter.id, "rejected", reject));
        actions.append(approve, reject);
        item.append(text, info, actions);
        reviewQueue.append(item);
      }
    } catch (error) {
      state.keeperKey = "";
      keeperSecret.value = "";
      reviewQueue.replaceChildren();
      showToast(error.message || "The private review path could not be opened.");
    }
  }

  document.getElementById("forestButton").addEventListener("click", () => showView("forest"));
  document.getElementById("galleryButton").addEventListener("click", () => showView("gallery"));
  document.getElementById("writeButton").addEventListener("click", () => composerDialog.showModal());
  document.getElementById("galleryWriteButton").addEventListener("click", () => composerDialog.showModal());
  document.getElementById("plantAloneButton").addEventListener("click", () => plantDialog.showModal());
  document.getElementById("closePlantDetail").addEventListener("click", () => {
    plantDetail.hidden = true;
    state.selectedPlantId = null;
    forestPlants.querySelectorAll(".plant-in-scene.highlighted").forEach((plant) => plant.classList.remove("highlighted"));
  });
  document.getElementById("visitPlantButton").addEventListener("click", visitLetterPlant);
  document.getElementById("inspiredPlantButton").addEventListener("click", plantForLetter);
  document.getElementById("loadMoreButton").addEventListener("click", exploreFurther);
  previousPathButton.addEventListener("click", () => {
    if (state.currentScenePage === 0) return;
    state.currentScenePage -= 1;
    state.selectedPlantId = null;
    renderPlants();
    forestScene.scrollIntoView({ behavior: "smooth", block: "start" });
  });
  document.getElementById("galleryMoreButton").addEventListener("click", loadGallery);
  plantFilter.addEventListener("change", () => {
    if (plantFilter.value !== "all") {
      const match = state.plants.findIndex((plant) => plant.plantType === plantFilter.value);
      if (match >= 0) state.currentScenePage = Math.floor(match / SCENE_PAGE_SIZE);
    }
    state.selectedPlantId = null;
    plantDetail.hidden = true;
    renderPlants();
  });
  gallerySort.addEventListener("change", () => {
    state.gallerySort = gallerySort.value;
    state.galleryPage = 0;
    state.galleryMore = true;
    state.galleryLoaded = false;
    letterGallery.replaceChildren();
    galleryEmpty.hidden = true;
    galleryMoreButton.hidden = true;
    if (!galleryView.hidden) loadGallery();
  });
  plantForm.addEventListener("submit", submitGardenPlant);
  letterForm.addEventListener("submit", submitLetter);
  galleryMoreButton.hidden = true;
  loadMoreButton.hidden = true;
  for (const closeButton of document.querySelectorAll("[data-close-dialog]")) {
    closeButton.addEventListener("click", closeDialogs);
  }
  for (const dialog of [composerDialog, readerDialog]) {
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) dialog.close();
    });
  }
  document.getElementById("keeperToggle").addEventListener("click", (event) => {
    const button = event.currentTarget;
    const opening = keeperPanel.hidden;
    keeperPanel.hidden = !opening;
    button.setAttribute("aria-expanded", String(opening));
    if (!opening) {
      keeperSecret.value = "";
      state.keeperKey = "";
      reviewQueue.replaceChildren();
    }
  });
  keeperPanel.addEventListener("submit", openReviewQueue);
  window.addEventListener("pagehide", () => {
    state.keeperKey = "";
    keeperSecret.value = "";
  });

  loadPlants();
})();
