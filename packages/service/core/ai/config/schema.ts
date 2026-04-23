import { connectionMongo, getMongoModel } from '../../../common/mongo';
const { Schema } = connectionMongo;
import type { SystemModelSchemaType } from '../type';

const SystemModelSchema = new Schema({
  model: {
    type: String,
    required: true,
    unique: true
  },
  metadata: {
    type: Object,
    required: true,
    default: {}
  },
  owner: {
    type: Schema.Types.ObjectId,
    ref: 'team_members',
    default: null
  },
  isGlobal: {
    type: Boolean,
    default: false
  }
});

export const MongoSystemModel = getMongoModel<SystemModelSchemaType>(
  'system_models',
  SystemModelSchema
);
