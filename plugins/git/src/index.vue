<template>
  <div class="git-plugin">
    <p v-if="error" role="alert">{{ error }}</p>
    <GitTool v-if="ready" :repos="repositories" @add-repo="chooseRepository" />
  </div>
</template>
<script setup>
import { ref, onMounted } from "vue"
import GitTool from "./gitTool/index.vue"
import { setRepositories, gitToolApi } from "./backend"
import { storageApi, callHost } from "@sdk/host-api"
const repositories = ref([])
const ready = ref(false)
const path = ref("")
const error = ref("")
const sync = () => setRepositories(repositories.value)
async function chooseRepository() {
  try {
    const selected = await callHost("system.selectDirectory", {
      title: "添加 Git 仓库"
    })
    if (!selected) return
    path.value = selected
    await add()
  } catch (e) {
    error.value = e.message
  }
}
async function add() {
  try {
    const localPath = path.value.trim()
    if (!localPath) return
    if (repositories.value.some((r) => r.localPath === localPath)) {
      error.value = "仓库已存在"
      return
    }
    const repo = {
      id: crypto.randomUUID(),
      name: localPath
        .split(/[\\\\/]/)
        .filter(Boolean)
        .pop(),
      localPath,
      createdAt: Date.now()
    }
    const next = [...repositories.value, repo]
    setRepositories(next)
    try {
      await gitToolApi.getGitToolStatus({ repoId: repo.id })
      await storageApi.set("repositories", JSON.parse(JSON.stringify(next)))
      repositories.value = next
    } catch (e) {
      sync()
      throw e
    }
    sync()
    path.value = ""
    error.value = ""
  } catch (e) {
    error.value = e.message
  }
}
onMounted(async () => {
  try {
    const saved = await storageApi.get("repositories")
    repositories.value = (Array.isArray(saved) ? saved : []).filter(
      (r, i, all) => all.findIndex((x) => x.id === r.id) === i
    )
    sync()
  } catch (e) {
    error.value = e.message
  } finally {
    ready.value = true
  }
})
</script>
<style>
html,
body,
#app {
  height: 100%;
  margin: 0;
}
#app,
.git-plugin {
  display: flex;
  flex: 1;
  min-height: 0;
  flex-direction: column;
}
.git-plugin {
  padding: 10px;
  gap: 8px;
}
</style>
