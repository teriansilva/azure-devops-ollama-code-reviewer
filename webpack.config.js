const path = require('path');
const CopyPlugin = require('copy-webpack-plugin');

module.exports = {
    entry: {
        'pr-generator': './src/pr-generator/index.ts'
    },
    output: {
        filename: '[name].js',
        path: path.resolve(__dirname, 'dist/pr-generator'),
        clean: true
    },
    resolve: {
        extensions: ['.ts', '.js']
    },
    module: {
        rules: [
            {
                test: /\.ts$/,
                use: {
                    loader: 'ts-loader',
                    options: {
                        configFile: 'src/pr-generator/tsconfig.json'
                    }
                },
                exclude: /node_modules/
            }
        ]
    },
    plugins: [
        new CopyPlugin({
            patterns: [
                { 
                    from: 'src/pr-generator/dialog.html', 
                    to: 'dialog.html' 
                }
            ]
        })
    ],
    externals: {
        // Azure DevOps SDK is loaded from the host
        'azure-devops-extension-sdk': 'SDK'
    },
    mode: 'production',
    devtool: 'source-map',
    optimization: {
        minimize: true
    },
    target: 'web'
};
