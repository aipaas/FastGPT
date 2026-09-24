import { Schema, getMongoModel } from '../../mongo';

export type S3DownloadAliasType = {
  aliasId: string;
  aliasKey: string;
  bucketName: string;
  objectKey: string;
  createTime: Date;
  updateTime: Date;
  lastIssuedAt: Date;
  purgeAt: Date;
};

const S3DownloadAliasSchema = new Schema({
  aliasId: {
    type: String,
    required: true
  },
  aliasKey: {
    type: String,
    required: true
  },
  bucketName: {
    type: String,
    required: true
  },
  objectKey: {
    type: String,
    required: true
  },
  createTime: {
    type: Date,
    required: true
  },
  updateTime: {
    type: Date,
    required: true
  },
  lastIssuedAt: {
    type: Date,
    required: true
  },
  purgeAt: {
    type: Date,
    required: true
  }
});

S3DownloadAliasSchema.index({ aliasId: 1 }, { unique: true });
S3DownloadAliasSchema.index({ aliasKey: 1 }, { unique: true });
S3DownloadAliasSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });

export const MongoS3DownloadAlias = getMongoModel<S3DownloadAliasType>(
  's3_download_aliases',
  S3DownloadAliasSchema
);
