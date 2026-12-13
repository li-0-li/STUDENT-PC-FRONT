/**
 * 学生端 · 课程设计（教师端发布/批阅，学生端只读 + 提交）
 *
 * 接口与小程序共用，路径不带端前缀：
 *   GET  /api/v1/course-designs
 *   GET  /api/v1/course-designs/{designId}
 *   POST /api/v1/course-designs/{designId}/submissions
 *   GET  /api/v1/course-designs/{designId}/submission
 */
import request from '../request'

/** 我的课程设计列表：{ list, total, page, pageSize } */
export function listCourseDesigns(params = {}) {
  return request.get('/api/v1/course-designs', { params })
}

/** 课程设计详情（含本人最新提交 mySubmission） */
export function getCourseDesign(designId) {
  return request.get(`/api/v1/course-designs/${designId}`)
}

/** 提交 / 退回后重交：{ answers:[{type:'text',name,content} | {type:'file',name,objectKey,size}] } */
export function submitCourseDesign(designId, data) {
  return request.post(`/api/v1/course-designs/${designId}/submissions`, data)
}

/** 本人最新提交（null = 未提交） */
export function getMyCourseDesignSubmission(designId) {
  return request.get(`/api/v1/course-designs/${designId}/submission`)
}
