const placeholderOutline = [
  "本周目标",
  "分工与时间节点",
  "风险与决议",
  "后续跟进",
];

export function NoteInfoPanel() {
  return (
    <div className="notes-panel-body">
      <section className="notes-panel-section">
        <h3>属性</h3>
        <dl className="notes-panel-props">
          <div>
            <dt>创建时间</dt>
            <dd>今天 10:12</dd>
          </div>
          <div>
            <dt>所属文件夹</dt>
            <dd>未分类</dd>
          </div>
          <div>
            <dt>标签</dt>
            <dd>
              <span className="notes-tag">会议</span>
              <span className="notes-tag">产品</span>
            </dd>
          </div>
        </dl>
      </section>

      <section className="notes-panel-section">
        <h3>大纲</h3>
        <ul className="notes-panel-outline" role="list">
          {placeholderOutline.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </section>

      <section className="notes-panel-section">
        <h3>相关笔记</h3>
        <ul className="notes-panel-related" role="list">
          <li>周报草稿</li>
          <li>灵感速记</li>
        </ul>
      </section>
    </div>
  );
}
