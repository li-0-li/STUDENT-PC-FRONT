<script setup>
/**
 * 人物资料卡（★ 2026-12-03 新增）
 *
 * 点击会话头像 / 群成员头像 / 作业实验布置教师头像后弹出。
 * 数据来自学生 PC 端自有接口 GET /api/v1/stu/users/{userId}/profile，
 * 只展示公开字段，不返回手机号、邮箱、身份证。
 */
import { ref, computed, watch } from 'vue'
import { getUserProfile } from '@/api/student/profile'
import { resolveAvatarUrl } from '@/utils/media'

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  userId: { type: [Number, String], default: null },
  name: { type: String, default: '' },
  avatarUrl: { type: String, default: '' }
})
const emit = defineEmits(['update:modelValue'])

const profile = ref(null)
const loading = ref(false)
const failed = ref(false)
const imgFailed = ref(false)

const visible = computed({
  get: () => props.modelValue,
  set: (v) => emit('update:modelValue', v)
})
const displayName = computed(() => profile.value?.nickName || props.name || '平台用户')
const displayAvatar = computed(() => imgFailed.value ? '' : resolveAvatarUrl(profile.value?.avatar || props.avatarUrl || ''))
const initial = computed(() => String(displayName.value || '?').slice(0, 1))
const roleText = computed(() => {
  const r = profile.value?.userRole
  return r === 'teacher' ? '教师' : r === 'student' ? '学生' : '平台用户'
})
const sexText = computed(() => {
  const s = String(profile.value?.sex ?? '')
  return s === '1' ? '男' : s === '0' ? '女' : '—'
})

watch(() => props.modelValue, (open) => {
  if (open) load()
})

async function load() {
  profile.value = null
  failed.value = false
  imgFailed.value = false
  if (!props.userId) return
  loading.value = true
  try {
    profile.value = (await getUserProfile(props.userId)) || null
  } catch {
    failed.value = true
  } finally {
    loading.value = false
  }
}
</script>

<template>
  <el-dialog v-model="visible" title="人物资料" width="420px" class="profile-card">
    <div v-loading="loading">
      <div class="pc-head">
        <span class="pc-avatar">
          <img v-if="displayAvatar" :src="displayAvatar" alt="" @error="imgFailed = true" />
          <template v-else>{{ initial }}</template>
        </span>
        <div class="pc-id">
          <div class="pc-name">{{ displayName }}</div>
          <div class="pc-sub">
            <el-tag size="small" effect="light" :type="roleText === '教师' ? 'success' : 'info'">
              {{ roleText }}
            </el-tag>
            <span v-if="profile?.userNo" class="small muted">{{ profile.userNo }}</span>
          </div>
        </div>
      </div>

      <el-descriptions :column="2" size="small" border class="pc-desc">
        <el-descriptions-item label="真实姓名">{{ profile?.realName || '—' }}</el-descriptions-item>
        <el-descriptions-item label="性别">{{ sexText }}</el-descriptions-item>
        <el-descriptions-item label="学院 / 部门">{{ profile?.deptName || '—' }}</el-descriptions-item>
        <el-descriptions-item label="班级">{{ profile?.className || '—' }}</el-descriptions-item>
        <el-descriptions-item label="职称 / 头衔">{{ profile?.jobTitle || profile?.title || '—' }}</el-descriptions-item>
        <el-descriptions-item label="认证状态">
          {{ profile?.certStatus === 'certified' ? '已认证' : (profile?.certStatus || '—') }}
        </el-descriptions-item>
      </el-descriptions>

      <div v-if="failed" class="small muted pc-tip">资料加载失败，当前仅显示会话中的昵称</div>
      <div v-else-if="!profile && !loading" class="small muted pc-tip">暂无更多公开资料</div>
    </div>
    <template #footer>
      <el-button @click="visible = false">关闭</el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.pc-head { display: flex; align-items: center; gap: 14px; padding: 4px 0 16px; }
.pc-avatar { flex: none; width: 58px; height: 58px; border-radius: 50%; overflow: hidden; display: inline-flex; align-items: center; justify-content: center; background: var(--brand-600); color: #fff; font-size: 22px; font-weight: 700; }
.pc-avatar img { width: 100%; height: 100%; object-fit: cover; }
.pc-id { min-width: 0; }
.pc-name { font-size: 17px; font-weight: 700; color: var(--ink-900); }
.pc-sub { display: flex; align-items: center; gap: 8px; margin-top: 6px; }
.pc-desc { margin-top: 4px; }
.pc-tip { margin-top: 12px; }
.small { font-size: 12px; }
.muted { color: var(--ink-500); }
</style>
