<template>
  <div class="git-plugin">
    <form @submit.prevent="add">
      <input
        v-model="path"
        placeholder="添加本地仓库绝对路径"
        required
      /><button>添加仓库</button><span>{{ error }}</span>
    </form>
    <GitTool v-if="ready" :repos="repositories" @add-repo="focusPath" />
  </div>
</template>
<script setup>
import { ref, onMounted } from "vue"
import GitTool from "./gitTool/index.vue"
import { setRepositories, gitToolApi } from "./backend"
import { storageApi } from "@sdk/host-api"
const repositories = ref([])
const ready = ref(false)
const addedRepositories = ref([])
const path = ref("")
const error = ref("")
const sync = () => setRepositories(repositories.value)
const focusPath = () => document.querySelector("input").focus()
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
  const next=[...repositories.value,repo]
  setRepositories(next)
  try {
    await gitToolApi.getGitToolStatus({repoId:repo.id})
    await storageApi.set("repositories",next)
    repositories.value=next
    addedRepositories.value=next
  }catch(e){sync();throw e}
  sync()
  path.value = ""
  error.value = ""
 } catch(e) {error.value=e.message}
}
onMounted(async () => {
  try {
    const saved = await storageApi.get("repositories")
    addedRepositories.value = Array.isArray(saved) ? saved : []
    repositories.value = [
      ...addedRepositories.value
    ].filter((r, i, all) => all.findIndex((x) => x.id === r.id) === i)
    sync()
  } catch (e) {
    error.value = e.message
  } finally {ready.value=true}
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
form {
  display: flex;
  gap: 8px;
}
form input {
  flex: 1;
}
</style>
