export class Posts {
  constructor(pg) {
    this.pg = pg;
  }

  async add(post) {
    const {title, body} = post;
    return (await this.pg.insert('posts', {title, body}, {returning: 'id'})).first.id;
  }

  async all() {
    return await this.pg.select('posts');
  }

  async find(id) {
    return (await this.pg.select('posts', '*', {id})).first;
  }

  async remove(id) {
    await this.pg.delete('posts', {id});
  }

  async save(id, post) {
    const {title, body} = post;
    await this.pg.update('posts', {title, body}, {id});
  }
}
